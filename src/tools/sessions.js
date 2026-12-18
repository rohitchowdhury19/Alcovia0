const {
  parseIsoDateTime,
  formatIstIso,
  isInWinterBreak,
  normalizeId,
} = require("../store");
const {
  resolveAuthorizedStudent,
  authorizeStudentAccess,
  err,
} = require("../auth");
const { ok, rejectUnknownArgs, formatPublicSession } = require("./common");

const TWELVE_HOURS_MS = 12 * 60 * 60 * 1000;
const MAX_MONTHLY_RESCHEDULES = 3;

function handleListSessions(state, caller, args) {
  const extraErr = rejectUnknownArgs(args, ["student_id", "status"]);
  if (extraErr) return extraErr;

  const resolved = resolveAuthorizedStudent(state, caller, args.student_id);
  if (!resolved.ok) return resolved;

  let statusFilter = null;
  if (args.status !== undefined && args.status !== null) {
    if (typeof args.status !== "string" || !["upcoming", "past"].includes(args.status.trim())) {
      return err("invalid_request", "Argument 'status' must be 'upcoming', 'past', or omitted.");
    }
    statusFilter = args.status.trim();
  }

  const nowMs = state.meta.nowMs;
  const filtered = state.sessions.filter((s) => {
    if (s.student_id !== resolved.student.student_id) return false;
    // Past sessions still marked "scheduled" (e.g. S006) and cancelled sessions (e.g. S009) are NOT upcoming.
    if (statusFilter === "upcoming") return s.status === "scheduled" && s.startMs >= nowMs;
    if (statusFilter === "past") return s.startMs < nowMs;
    return true;
  });

  filtered.sort((a, b) => a.startMs - b.startMs || a.session_id.localeCompare(b.session_id));
  return ok({ sessions: filtered.map(formatPublicSession) });
}

function resolveTargetSession(state, caller, rawSessionId) {
  if (rawSessionId === undefined || rawSessionId === null || (typeof rawSessionId === "string" && !rawSessionId.trim())) {
    const upcomingCount = state.sessions.filter(
      (s) => caller.accessibleStudentIds.has(s.student_id) && s.status === "scheduled" && s.startMs >= state.meta.nowMs
    ).length;
    if (upcomingCount > 1) {
      return err("needs_clarification", "Multiple upcoming sessions exist. Please specify which session_id to reschedule.");
    }
    return err("invalid_request", "Missing required argument 'session_id'.");
  }
  if (typeof rawSessionId !== "string") {
    return err("invalid_request", "Argument 'session_id' must be a string.");
  }

  const session = state.sessionsById.get(normalizeId(rawSessionId));
  if (!session) {
    return err("not_found", `Session '${rawSessionId.trim()}' was not found.`);
  }

  // Enforce authorization BEFORE inspecting or leaking any session policy state.
  const authResult = authorizeStudentAccess(caller, session.student_id);
  if (!authResult.ok) return authResult;

  return { ok: true, session };
}

function validateExistingSessionForReschedule(state, session) {
  const student = state.studentsById.get(session.student_id);
  if (!student || student.status !== "active") {
    return err(
      "invalid_request",
      `Cannot reschedule session '${session.session_id}' because student '${session.student_id}' is currently ${student ? student.status : "inactive"}.`
    );
  }
  if (session.status !== "scheduled") {
    return err("invalid_request", `Session '${session.session_id}' cannot be rescheduled because its status is '${session.status}'.`);
  }
  const nowMs = state.meta.nowMs;
  if (session.startMs <= nowMs) {
    return err("invalid_request", `Session '${session.session_id}' cannot be rescheduled because its scheduled time (${session.start}) is already in the past.`);
  }
  if (session.startMs - nowMs < TWELVE_HOURS_MS) {
    return err(
      "invalid_request",
      `Session '${session.session_id}' starts within 12 hours (${session.start}). Rescheduling requires at least 12 hours' notice; escalate to coach if an exception is needed.`
    );
  }
  return null;
}

function findSessionOverlap(state, session, newStartMs) {
  const newEndMs = newStartMs + session.duration_min * 60 * 1000;
  for (const other of state.sessions) {
    if (other.session_id === session.session_id || other.status === "cancelled") continue;
    const otherEnd = other.startMs + other.duration_min * 60 * 1000;
    if (newStartMs >= otherEnd || other.startMs >= newEndMs) continue;

    if (other.student_id === session.student_id) {
      return err("invalid_request", `Student already has another session (${other.session_id} at ${other.start}) overlapping the requested time.`);
    }
    if (other.mentor_id === session.mentor_id) {
      // Privacy: do not reveal the other student's ID, name, or session details.
      return err("invalid_request", `Mentor ${session.mentor_name} is not available at the requested time due to an existing booking.`);
    }
  }
  return null;
}

function validateRequestedSlot(state, store, session, rawNewDatetime) {
  if (rawNewDatetime === undefined || rawNewDatetime === null) {
    return { error: err("needs_clarification", "Please provide 'new_datetime' as an ISO-8601 date and time (e.g. 2026-12-28T17:30:00+05:30).") };
  }
  const parsed = parseIsoDateTime(rawNewDatetime);
  if (parsed.errorKind) {
    return { error: err(parsed.errorKind, parsed.message) };
  }

  const newStartMs = parsed.ms;
  if (newStartMs === session.startMs) {
    return { error: err("invalid_request", "New session time is identical to the currently scheduled time.") };
  }
  if (newStartMs <= state.meta.nowMs) {
    return { error: err("invalid_request", "Requested 'new_datetime' must be in the future.") };
  }
  if (newStartMs - state.meta.nowMs < TWELVE_HOURS_MS) {
    return { error: err("invalid_request", "Requested 'new_datetime' must be at least 12 hours from now to satisfy the 12-hour notice policy.") };
  }
  if (isInWinterBreak(newStartMs, session.duration_min)) {
    return { error: err("invalid_request", "Cannot reschedule into the winter break (30 December through 3 January inclusive); no sessions run during this period.") };
  }
  if (store.getRescheduleCount(session.student_id, state.meta.nowMonth) >= MAX_MONTHLY_RESCHEDULES) {
    return {
      error: err(
        "invalid_request",
        `Monthly reschedule limit reached: student '${session.student_id}' has already used all ${MAX_MONTHLY_RESCHEDULES} reschedules allowed this month. Please escalate to coach for assistance.`
      ),
    };
  }
  const overlapErr = findSessionOverlap(state, session, newStartMs);
  if (overlapErr) return { error: overlapErr };

  return { newStartMs };
}

function handleRescheduleSession(state, caller, args, store) {
  const extraErr = rejectUnknownArgs(args, ["session_id", "new_datetime"]);
  if (extraErr) return extraErr;

  const target = resolveTargetSession(state, caller, args.session_id);
  if (!target.ok) return target;
  const { session } = target;

  const existingErr = validateExistingSessionForReschedule(state, session);
  if (existingErr) return existingErr;

  const slot = validateRequestedSlot(state, store, session, args.new_datetime);
  if (slot.error) return slot.error;

  const previousStart = session.start;
  const newStartIso = formatIstIso(slot.newStartMs);
  session.start = newStartIso;
  session.startMs = slot.newStartMs;
  store.incrementRescheduleCount(session.student_id, state.meta.nowMonth);

  store.appendActionLog({
    tool: "reschedule_session",
    caller_id: caller.callerId,
    role: caller.role,
    student_id: session.student_id,
    session_id: session.session_id,
    previous_start: previousStart,
    new_start: newStartIso,
  });

  return ok({ session: formatPublicSession(session) });
}

module.exports = {
  handleListSessions,
  handleRescheduleSession,
};
