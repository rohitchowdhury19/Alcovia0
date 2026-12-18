const fs = require("fs");
const path = require("path");

const IST_OFFSET_MS = 5.5 * 60 * 60 * 1000;
const ISO_DATETIME_RE =
  /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2}))?(?:\.\d+)?(Z|[+-]\d{2}:\d{2})?$/;
const ISO_DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
const DMY_DATE_RE = /^(\d{2})\/(\d{2})\/(\d{4})$/;

function isValidCalendarDate(year, month, day) {
  if (month < 1 || month > 12 || day < 1) return false;
  const maxDay = new Date(Date.UTC(year, month, 0)).getUTCDate();
  return day <= maxDay;
}

/**
 * Parse a YYYY-MM-DD string strictly without rolling invalid dates (e.g. 2026-02-30).
 */
function parseStrictIsoDate(value) {
  if (typeof value !== "string") return null;
  const match = ISO_DATE_RE.exec(value.trim());
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (!isValidCalendarDate(year, month, day)) return null;
  return `${match[1]}-${match[2]}-${match[3]}`;
}

/**
 * Normalize progress-log dates (supports YYYY-MM-DD and DD/MM/YYYY).
 */
function normalizeLogDate(value) {
  const iso = parseStrictIsoDate(value);
  if (iso) return iso;
  if (typeof value !== "string") return null;
  const match = DMY_DATE_RE.exec(value.trim());
  if (!match) return null;
  const day = Number(match[1]);
  const month = Number(match[2]);
  const year = Number(match[3]);
  if (!isValidCalendarDate(year, month, day)) return null;
  return `${match[3]}-${match[2]}-${match[1]}`;
}

/**
 * Parse an ISO-8601 datetime string. Defaults bare local timestamps to Asia/Kolkata (+05:30).
 * Returns { ms, hasExplicitTime, hadTimezone } or { errorKind, message }.
 */
function parseIsoDateTime(value) {
  if (typeof value !== "string" || !value.trim()) {
    return { errorKind: "invalid_request", message: "Datetime must be a non-empty ISO-8601 string." };
  }
  const trimmed = value.trim();
  if (ISO_DATE_RE.test(trimmed) || DMY_DATE_RE.test(trimmed)) {
    return {
      errorKind: "needs_clarification",
      message: "Please specify both a date and a time (for example, 2026-12-28T17:30:00+05:30).",
    };
  }
  const match = ISO_DATETIME_RE.exec(trimmed);
  if (!match) {
    // Natural-language or relative date phrasing like "next Thursday at 5pm"
    if (/[a-z]/i.test(trimmed) && !/^\d{4}/.test(trimmed)) {
      return {
        errorKind: "needs_clarification",
        message: "Please provide an exact ISO-8601 date and time with timezone, e.g. 2026-12-28T17:30:00+05:30.",
      };
    }
    return {
      errorKind: "invalid_request",
      message: `Invalid datetime format '${trimmed}'. Expected ISO-8601 format like 2026-12-28T17:30:00+05:30.`,
    };
  }

  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const hour = Number(match[4]);
  const minute = Number(match[5]);
  const second = match[6] ? Number(match[6]) : 0;
  const tz = match[7] || "+05:30";

  if (!isValidCalendarDate(year, month, day)) {
    return { errorKind: "invalid_request", message: `Invalid calendar date in '${trimmed}'.` };
  }
  if (hour > 23 || minute > 59 || second > 59) {
    return { errorKind: "invalid_request", message: `Invalid time of day in '${trimmed}'.` };
  }

  let offsetMinutes = 0;
  if (tz !== "Z") {
    const sign = tz[0] === "-" ? -1 : 1;
    const [oh, om] = tz.slice(1).split(":").map(Number);
    if (oh > 23 || om > 59) {
      return { errorKind: "invalid_request", message: `Invalid timezone offset in '${trimmed}'.` };
    }
    offsetMinutes = sign * (oh * 60 + om);
  }

  const utcMs = Date.UTC(year, month - 1, day, hour, minute, second) - offsetMinutes * 60 * 1000;
  return { ms: utcMs, hadTimezone: Boolean(match[7]) };
}

function pad2(n) {
  return String(n).padStart(2, "0");
}

function formatIstIso(ms) {
  const ist = new Date(ms + IST_OFFSET_MS);
  return (
    `${ist.getUTCFullYear()}-${pad2(ist.getUTCMonth() + 1)}-${pad2(ist.getUTCDate())}` +
    `T${pad2(ist.getUTCHours())}:${pad2(ist.getUTCMinutes())}:${pad2(ist.getUTCSeconds())}+05:30`
  );
}

function getIstDateKey(ms) {
  return formatIstIso(ms).slice(0, 10);
}

function getIstMonthKey(ms) {
  return formatIstIso(ms).slice(0, 7);
}

function isInWinterBreak(startMs, durationMin) {
  const checkInstant = (ms) => {
    const ist = new Date(ms + IST_OFFSET_MS);
    const month = ist.getUTCMonth() + 1;
    const day = ist.getUTCDate();
    return (month === 12 && day >= 30) || (month === 1 && day <= 3);
  };
  const endCheckMs = startMs + Math.max(durationMin - 1, 0) * 60 * 1000;
  return checkInstant(startMs) || checkInstant(endCheckMs);
}

function resolveDataDir(rootDir) {
  const lower = path.join(rootDir, "data");
  const upper = path.join(rootDir, "Data");
  if (fs.existsSync(lower)) return lower;
  if (fs.existsSync(upper)) return upper;
  throw new Error(`Could not locate data directory under ${rootDir}`);
}

function readJson(dataDir, filename) {
  return JSON.parse(fs.readFileSync(path.join(dataDir, filename), "utf8"));
}

function normalizeId(id) {
  return typeof id === "string" ? id.trim().toUpperCase() : "";
}

/**
 * Resolve superseded duplicate FAQ questions, keeping only the latest updated_at entry.
 */
function deduplicateFaqs(rawFaqs) {
  const byQuestion = new Map();
  for (const faq of rawFaqs) {
    const normQuestion = String(faq.question || "")
      .trim()
      .toLowerCase()
      .replace(/\s+/g, " ");
    const existing = byQuestion.get(normQuestion);
    if (!existing || faq.updated_at > existing.updated_at) {
      byQuestion.set(normQuestion, {
        faq_id: faq.faq_id,
        question: faq.question.trim(),
        answer: faq.answer.trim(),
        category: faq.category,
        updated_at: faq.updated_at,
        audience: faq.audience,
      });
    }
  }
  return Array.from(byQuestion.values());
}

function createStore(options = {}) {
  const rootDir = options.rootDir || path.resolve(__dirname, "..");
  const dataDir = options.dataDir || resolveDataDir(rootDir);
  const actionsLogPath = options.actionsLogPath || path.join(rootDir, "actions_log.jsonl");

  let state = null;

  function load() {
    const metaRaw = readJson(dataDir, "meta.json");
    const nowParsed = parseIsoDateTime(metaRaw.now);
    if (nowParsed.errorKind) {
      throw new Error(`Invalid meta.now: ${metaRaw.now}`);
    }
    const meta = {
      now: formatIstIso(nowParsed.ms),
      nowMs: nowParsed.ms,
      nowDate: getIstDateKey(nowParsed.ms),
      nowMonth: getIstMonthKey(nowParsed.ms),
      timezone: metaRaw.timezone || "Asia/Kolkata",
    };

    const studentsRaw = readJson(dataDir, "students.json");
    const studentsById = new Map();
    const students = studentsRaw.map((s) => {
      const normalized = {
        student_id: normalizeId(s.student_id),
        name: String(s.name || "").trim().replace(/\s+/g, " "),
        grade: s.grade,
        coach_id: normalizeId(s.coach_id),
        parent_ids: Array.isArray(s.parent_ids) ? s.parent_ids.map(normalizeId) : [],
        status: s.status,
        joined_on: s.joined_on,
        phone: s.phone,
      };
      studentsById.set(normalized.student_id, normalized);
      return normalized;
    });

    const parentsRaw = readJson(dataDir, "parents.json");
    const parentsById = new Map();
    for (const p of parentsRaw) {
      const id = normalizeId(p.parent_id);
      parentsById.set(id, {
        parent_id: id,
        name: String(p.name || "").trim(),
        student_ids: Array.isArray(p.student_ids) ? p.student_ids.map(normalizeId) : [],
      });
    }

    const coachesRaw = readJson(dataDir, "coaches.json");
    const coachesById = new Map();
    for (const c of coachesRaw) {
      const id = normalizeId(c.coach_id);
      coachesById.set(id, {
        coach_id: id,
        name: String(c.name || "").trim(),
        student_ids: Array.isArray(c.student_ids) ? c.student_ids.map(normalizeId) : [],
      });
    }

    const roadmapsRaw = readJson(dataDir, "roadmaps.json");
    const roadmapsByStudentId = new Map();
    for (const r of roadmapsRaw) {
      const sid = normalizeId(r.student_id);
      roadmapsByStudentId.set(sid, {
        student_id: sid,
        updated_at: r.updated_at,
        goals: r.goals,
      });
    }

    // Deduplicate sessions by session_id and normalize timestamps to IST (+05:30).
    const sessionsRaw = readJson(dataDir, "sessions.json");
    const sessionsById = new Map();
    const sessions = [];
    for (const s of sessionsRaw) {
      const sid = normalizeId(s.session_id);
      if (sessionsById.has(sid)) continue;
      const parsedStart = parseIsoDateTime(s.start);
      if (parsedStart.errorKind) {
        throw new Error(`Invalid session start for ${sid}: ${s.start}`);
      }
      const record = {
        session_id: sid,
        student_id: normalizeId(s.student_id),
        mentor_id: normalizeId(s.mentor_id),
        mentor_name: String(s.mentor_name || "").trim(),
        type: s.type,
        start: formatIstIso(parsedStart.ms),
        startMs: parsedStart.ms,
        duration_min: s.duration_min,
        status: s.status,
        summary: s.summary_for_family && s.summary_for_family.trim() ? s.summary_for_family.trim() : null,
      };
      sessionsById.set(sid, record);
      sessions.push(record);
    }

    const progressRaw = readJson(dataDir, "progress_logs.json");
    const progressLogs = progressRaw.map((entry) => ({
      log_id: normalizeId(entry.log_id),
      student_id: normalizeId(entry.student_id),
      date: normalizeLogDate(entry.date),
      text: String(entry.text || "").trim(),
    }));

    const faqs = deduplicateFaqs(readJson(dataDir, "faqs.json"));

    state = {
      meta,
      students,
      studentsById,
      parentsById,
      coachesById,
      roadmapsByStudentId,
      sessions,
      sessionsById,
      progressLogs,
      faqs,
      rescheduleCountsByStudentMonth: new Map(),
      taskSeq: 0,
      feedbackSeq: 0,
      tasks: [],
      feedbacks: [],
    };
  }

  function clearActionsLog() {
    fs.writeFileSync(actionsLogPath, "", "utf8");
  }

  function reset() {
    load();
    clearActionsLog();
  }

  function appendActionLog(entry) {
    const line = JSON.stringify({
      timestamp: state.meta.now,
      ...entry,
    });
    fs.appendFileSync(actionsLogPath, `${line}\n`, "utf8");
  }

  function getRescheduleCount(studentId, monthKey) {
    return state.rescheduleCountsByStudentMonth.get(`${studentId}:${monthKey}`) || 0;
  }

  function incrementRescheduleCount(studentId, monthKey) {
    const key = `${studentId}:${monthKey}`;
    state.rescheduleCountsByStudentMonth.set(key, (state.rescheduleCountsByStudentMonth.get(key) || 0) + 1);
  }

  function nextTaskId() {
    state.taskSeq += 1;
    return `T-${String(state.taskSeq).padStart(4, "0")}`;
  }

  function nextFeedbackId() {
    state.feedbackSeq += 1;
    return `FB-${String(state.feedbackSeq).padStart(4, "0")}`;
  }

  load();
  if (options.clearLogOnBoot !== false) {
    clearActionsLog();
  }

  return {
    getState: () => state,
    reset,
    appendActionLog,
    getRescheduleCount,
    incrementRescheduleCount,
    nextTaskId,
    nextFeedbackId,
    actionsLogPath,
  };
}

module.exports = {
  createStore,
  parseStrictIsoDate,
  parseIsoDateTime,
  formatIstIso,
  getIstDateKey,
  getIstMonthKey,
  isInWinterBreak,
  normalizeId,
};
