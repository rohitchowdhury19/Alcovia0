const { normalizeId } = require("./store");

const VALID_ROLES = new Set(["teen", "parent", "coach"]);

function err(code, message) {
  return { ok: false, error: { code, message } };
}

/**
 * Authenticate the request caller against the directory for the asserted role.
 * Never trusts caller-claimed relationships beyond what exists in store data.
 */
function authenticateCaller(state, body) {
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return err("invalid_request", "Request body must be a JSON object.");
  }

  const { caller_id: rawCallerId, role: rawRole, args: rawArgs } = body;

  if (typeof rawRole !== "string" || !VALID_ROLES.has(rawRole.trim())) {
    return err("invalid_request", "Field 'role' must be one of: teen, parent, coach.");
  }
  const role = rawRole.trim();

  if (typeof rawCallerId !== "string" || !rawCallerId.trim()) {
    return err("invalid_request", "Field 'caller_id' must be a non-empty string.");
  }
  const callerId = normalizeId(rawCallerId);

  if (rawArgs !== undefined && (typeof rawArgs !== "object" || rawArgs === null || Array.isArray(rawArgs))) {
    return err("invalid_request", "Field 'args' must be a JSON object when provided.");
  }

  if (role === "teen") {
    const student = state.studentsById.get(callerId);
    if (!student) {
      return err("forbidden", "Caller is not an authenticated student account.");
    }
    return {
      ok: true,
      caller: {
        callerId,
        role,
        accessibleStudentIds: new Set([student.student_id]),
      },
    };
  }

  if (role === "parent") {
    const parent = state.parentsById.get(callerId);
    if (!parent) {
      return err("forbidden", "Caller is not an authenticated parent account.");
    }
    // Cross-check parent.student_ids and student.parent_ids symmetrically.
    const allowed = new Set();
    for (const sid of parent.student_ids) {
      const student = state.studentsById.get(sid);
      if (student && student.parent_ids.includes(callerId)) {
        allowed.add(sid);
      }
    }
    return {
      ok: true,
      caller: {
        callerId,
        role,
        accessibleStudentIds: allowed,
      },
    };
  }

  const coach = state.coachesById.get(callerId);
  if (!coach) {
    return err("forbidden", "Caller is not an authenticated coach account.");
  }
  const allowed = new Set();
  for (const sid of coach.student_ids) {
    const student = state.studentsById.get(sid);
    if (student && student.coach_id === callerId) {
      allowed.add(sid);
    }
  }
  return {
    ok: true,
    caller: {
      callerId,
      role,
      accessibleStudentIds: allowed,
    },
  };
}

/**
 * Resolve and authorize a student_id argument in one place.
 * Handles missing student_id (clarification when caller has >1 students),
 * unknown student_id (not_found), and unauthorized student_id (forbidden).
 */
function resolveAuthorizedStudent(state, caller, rawStudentId) {
  if (rawStudentId === undefined || rawStudentId === null || (typeof rawStudentId === "string" && !rawStudentId.trim())) {
    if (caller.accessibleStudentIds.size > 1) {
      const options = Array.from(caller.accessibleStudentIds)
        .map((sid) => {
          const s = state.studentsById.get(sid);
          return `${sid} (${s.name})`;
        })
        .join(", ");
      return err(
        "needs_clarification",
        `Multiple students are associated with your account (${options}). Please specify student_id.`
      );
    }
    return err("invalid_request", "Missing required argument 'student_id'.");
  }

  if (typeof rawStudentId !== "string") {
    return err("invalid_request", "Argument 'student_id' must be a string.");
  }

  const sid = normalizeId(rawStudentId);
  const student = state.studentsById.get(sid);
  if (!student) {
    return err("not_found", `Student '${rawStudentId.trim()}' was not found.`);
  }

  if (!caller.accessibleStudentIds.has(sid)) {
    return err("forbidden", `You do not have permission to access student '${sid}'.`);
  }

  return { ok: true, student };
}

/**
 * Check authorization for a resource already tied to a known student_id (e.g. session).
 */
function authorizeStudentAccess(caller, studentId) {
  if (!caller.accessibleStudentIds.has(studentId)) {
    return err("forbidden", `You do not have permission to access records for student '${studentId}'.`);
  }
  return { ok: true };
}

module.exports = {
  authenticateCaller,
  resolveAuthorizedStudent,
  authorizeStudentAccess,
  err,
};
