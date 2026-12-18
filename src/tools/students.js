const { parseStrictIsoDate } = require("../store");
const { resolveAuthorizedStudent, err } = require("../auth");
const { ok, rejectUnknownArgs } = require("./common");

const CONTRADICTION_RE = /\b(pending|not submitted|not done|incomplete|in progress|yet to|still pending|overdue)\b/i;

function handleListStudents(state, caller, args) {
  const extraErr = rejectUnknownArgs(args, ["name"]);
  if (extraErr) return extraErr;

  let nameFilter = null;
  if (args.name !== undefined && args.name !== null) {
    if (typeof args.name !== "string") {
      return err("invalid_request", "Argument 'name' must be a string.");
    }
    const trimmed = args.name.trim().replace(/\s+/g, " ").toLowerCase();
    if (trimmed) nameFilter = trimmed;
  }

  const students = [];
  for (const sid of caller.accessibleStudentIds) {
    const s = state.studentsById.get(sid);
    if (!s) continue;
    if (nameFilter && !s.name.toLowerCase().includes(nameFilter)) continue;
    students.push({
      student_id: s.student_id,
      name: s.name,
      grade: s.grade,
      coach_id: s.coach_id,
      status: s.status,
    });
  }

  students.sort((a, b) => a.student_id.localeCompare(b.student_id));
  return ok({ students });
}

function findMilestoneDiscrepancy(roadmapUpdatedAt, milestone, newerLogs) {
  if (milestone.status !== "done") return null;
  const titleLower = milestone.title.toLowerCase();
  for (const log of newerLogs) {
    if (log.text.toLowerCase().includes(titleLower) && CONTRADICTION_RE.test(log.text)) {
      return (
        `Roadmap (updated ${roadmapUpdatedAt}) marks '${milestone.title}' (${milestone.milestone_id}) as 'done', ` +
        `but newer progress log ${log.log_id} (${log.date}) reports: "${log.text}"`
      );
    }
  }
  return null;
}

function handleGetRoadmap(state, caller, args) {
  const extraErr = rejectUnknownArgs(args, ["student_id"]);
  if (extraErr) return extraErr;

  const resolved = resolveAuthorizedStudent(state, caller, args.student_id);
  if (!resolved.ok) return resolved;

  const roadmap = state.roadmapsByStudentId.get(resolved.student.student_id);
  if (!roadmap) {
    return err("not_found", `No roadmap has been created for student '${resolved.student.student_id}' yet.`);
  }

  // Cross-check newer progress logs for status contradictions (e.g., L057 vs ST002-G1-M2).
  const newerLogs = state.progressLogs.filter(
    (log) => log.student_id === resolved.student.student_id && log.date > roadmap.updated_at
  );

  const warnings = [];
  const goals = roadmap.goals.map((goal) => ({
    goal_id: goal.goal_id,
    title: goal.title,
    milestones: goal.milestones.map((m) => {
      const mOut = {
        milestone_id: m.milestone_id,
        title: m.title,
        status: m.status,
        due_date: m.due_date,
      };
      const discrepancy = findMilestoneDiscrepancy(roadmap.updated_at, m, newerLogs);
      if (discrepancy) {
        mOut.discrepancy = discrepancy;
        warnings.push(discrepancy);
      }
      return mOut;
    }),
  }));

  const payload = {
    student_id: roadmap.student_id,
    updated_at: roadmap.updated_at,
    goals,
  };
  if (warnings.length > 0) {
    payload.warnings = warnings;
  }
  return ok(payload);
}

function handleGetProgress(state, caller, args) {
  const extraErr = rejectUnknownArgs(args, ["student_id", "from", "to"]);
  if (extraErr) return extraErr;

  const resolved = resolveAuthorizedStudent(state, caller, args.student_id);
  if (!resolved.ok) return resolved;

  const fromDate = args.from !== undefined && args.from !== null ? parseStrictIsoDate(args.from) : null;
  if (args.from !== undefined && args.from !== null && !fromDate) {
    return err("invalid_request", "Argument 'from' must be a valid calendar date in YYYY-MM-DD format.");
  }

  const toDate = args.to !== undefined && args.to !== null ? parseStrictIsoDate(args.to) : null;
  if (args.to !== undefined && args.to !== null && !toDate) {
    return err("invalid_request", "Argument 'to' must be a valid calendar date in YYYY-MM-DD format.");
  }

  if (fromDate && toDate && fromDate > toDate) {
    return err("invalid_request", `Invalid date range: 'from' (${fromDate}) is after 'to' (${toDate}).`);
  }

  const entries = state.progressLogs
    .filter((entry) => {
      if (entry.student_id !== resolved.student.student_id) return false;
      if (fromDate && entry.date < fromDate) return false;
      if (toDate && entry.date > toDate) return false;
      return true;
    })
    .sort((a, b) => a.date.localeCompare(b.date) || a.log_id.localeCompare(b.log_id))
    .map((entry) => ({
      log_id: entry.log_id,
      student_id: entry.student_id,
      date: entry.date,
      text: entry.text,
    }));

  return ok({ entries });
}

module.exports = {
  handleListStudents,
  handleGetRoadmap,
  handleGetProgress,
};
