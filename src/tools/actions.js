const { resolveAuthorizedStudent } = require("../auth");
const { ok, rejectUnknownArgs, requireNonEmptyString } = require("./common");

function handleEscalateToCoach(state, caller, args, store) {
  const extraErr = rejectUnknownArgs(args, ["student_id", "reason", "summary"]);
  if (extraErr) return extraErr;

  const resolved = resolveAuthorizedStudent(state, caller, args.student_id);
  if (!resolved.ok) return resolved;
  const { student } = resolved;

  const reasonCheck = requireNonEmptyString(args, "reason");
  if (reasonCheck.error) return reasonCheck.error;

  const summaryCheck = requireNonEmptyString(args, "summary");
  if (summaryCheck.error) return summaryCheck.error;

  const taskId = store.nextTaskId();
  const task = {
    task_id: taskId,
    student_id: student.student_id,
    coach_id: student.coach_id,
    reason: reasonCheck.value,
  };
  state.tasks.push({ ...task, summary: summaryCheck.value, caller_id: caller.callerId, role: caller.role });

  store.appendActionLog({
    tool: "escalate_to_coach",
    caller_id: caller.callerId,
    role: caller.role,
    task_id: taskId,
    student_id: student.student_id,
    coach_id: student.coach_id,
    reason: reasonCheck.value,
    summary: summaryCheck.value,
  });

  return ok({ task });
}

function handleLogFeedback(state, caller, args, store) {
  const extraErr = rejectUnknownArgs(args, ["student_id", "text"]);
  if (extraErr) return extraErr;

  const resolved = resolveAuthorizedStudent(state, caller, args.student_id);
  if (!resolved.ok) return resolved;
  const { student } = resolved;

  const textCheck = requireNonEmptyString(args, "text");
  if (textCheck.error) return textCheck.error;

  const feedbackId = store.nextFeedbackId();
  const feedback = {
    feedback_id: feedbackId,
    student_id: student.student_id,
  };
  state.feedbacks.push({ ...feedback, text: textCheck.value, caller_id: caller.callerId, role: caller.role });

  store.appendActionLog({
    tool: "log_feedback",
    caller_id: caller.callerId,
    role: caller.role,
    feedback_id: feedbackId,
    student_id: student.student_id,
    text: textCheck.value,
  });

  return ok({ feedback });
}

module.exports = {
  handleEscalateToCoach,
  handleLogFeedback,
};
