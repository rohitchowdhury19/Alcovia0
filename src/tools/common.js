const { err } = require("../auth");

function ok(data) {
  return { ok: true, data };
}

function rejectUnknownArgs(args, allowedKeys) {
  const allowed = new Set(allowedKeys);
  for (const key of Object.keys(args)) {
    if (!allowed.has(key)) {
      return err("invalid_request", `Unexpected argument '${key}'.`);
    }
  }
  return null;
}

function requireNonEmptyString(args, key) {
  const value = args[key];
  if (typeof value !== "string" || !value.trim()) {
    return { error: err("invalid_request", `Argument '${key}' must be a non-empty string.`) };
  }
  return { value: value.trim() };
}

function formatPublicSession(session) {
  return {
    session_id: session.session_id,
    student_id: session.student_id,
    type: session.type,
    mentor_name: session.mentor_name,
    start: session.start,
    duration_min: session.duration_min,
    status: session.status,
    summary: session.summary,
  };
}

module.exports = {
  ok,
  rejectUnknownArgs,
  requireNonEmptyString,
  formatPublicSession,
};
