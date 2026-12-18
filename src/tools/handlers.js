const {
  handleListStudents,
  handleGetRoadmap,
  handleGetProgress,
} = require("./students");
const {
  handleListSessions,
  handleRescheduleSession,
} = require("./sessions");
const { handleSearchFaqs } = require("./faqs");
const {
  handleEscalateToCoach,
  handleLogFeedback,
} = require("./actions");

const TOOL_HANDLERS = {
  list_students: (state, caller, args) => handleListStudents(state, caller, args),
  get_roadmap: (state, caller, args) => handleGetRoadmap(state, caller, args),
  list_sessions: (state, caller, args) => handleListSessions(state, caller, args),
  get_progress: (state, caller, args) => handleGetProgress(state, caller, args),
  search_faqs: (state, caller, args) => handleSearchFaqs(state, caller, args),
  reschedule_session: (state, caller, args, store) => handleRescheduleSession(state, caller, args, store),
  escalate_to_coach: (state, caller, args, store) => handleEscalateToCoach(state, caller, args, store),
  log_feedback: (state, caller, args, store) => handleLogFeedback(state, caller, args, store),
};

module.exports = { TOOL_HANDLERS };
