const TOOL_DEFINITIONS = [
  {
    name: "list_students",
    description:
      "List the students the authenticated caller is allowed to view or act for. " +
      "Call this first when the caller is a parent with multiple children or a coach, or when resolving a student by name (case- and whitespace-insensitive substring match). " +
      "Privacy: returns only non-PII summary fields (student_id, name, grade, coach_id, status) scoped strictly to the caller's authorized students; returns an empty list if no authorized student matches the name filter. " +
      "Errors: 'forbidden' if caller_id/role is invalid; 'invalid_request' for malformed arguments.",
    parameters: {
      type: "object",
      properties: {
        name: {
          type: "string",
          description: "Optional case-insensitive substring filter against student name (e.g. 'Aarav').",
        },
      },
      required: [],
      additionalProperties: false,
    },
  },
  {
    name: "get_roadmap",
    description:
      "Retrieve a student's annual goals and milestones with statuses ('done', 'in_progress', 'not_started') and due dates. " +
      "Requires student_id; if you only know a student's name or caller has multiple students, call list_students first. " +
      "Accuracy check: compares the roadmap against newer progress logs and includes a 'warnings' array (and milestone 'discrepancy' note) if a recent progress entry contradicts a milestone's recorded status—surface that discrepancy to the user rather than stating an unconfirmed status as fact. " +
      "Errors: 'forbidden' if caller lacks access to student_id; 'not_found' if student_id does not exist or the student has no roadmap created yet (e.g. newly onboarded); 'needs_clarification' if student_id is omitted by a caller with multiple students; 'invalid_request' for malformed args.",
    parameters: {
      type: "object",
      properties: {
        student_id: {
          type: "string",
          description: "Target student ID (e.g. 'ST001').",
        },
      },
      required: ["student_id"],
      additionalProperties: false,
    },
  },
  {
    name: "list_sessions",
    description:
      "List mentor/coach sessions for a student, sorted earliest first by start time in Asia/Kolkata (+05:30). " +
      "Filter with status='upcoming' (future non-cancelled scheduled sessions relative to program clock), status='past' (sessions before program clock), or omit status to return all sessions including cancelled ones. " +
      "Privacy: returns only family-safe 'summary' (never internal mentor notes). " +
      "Errors: 'forbidden' if caller lacks access to student_id; 'not_found' if student_id does not exist; 'needs_clarification' if student_id is omitted by a caller with multiple students; 'invalid_request' for invalid status filter or malformed args.",
    parameters: {
      type: "object",
      properties: {
        student_id: {
          type: "string",
          description: "Target student ID (e.g. 'ST001').",
        },
        status: {
          type: "string",
          enum: ["upcoming", "past"],
          description: "Optional filter: 'upcoming' for future scheduled sessions, 'past' for sessions before now, or omit for all sessions.",
        },
      },
      required: ["student_id"],
      additionalProperties: false,
    },
  },
  {
    name: "get_progress",
    description:
      "Retrieve dated coach progress entries for a student, sorted earliest first, optionally bounded by an inclusive YYYY-MM-DD date range ('from' and 'to'). " +
      "Returns an empty entries list if the student has no entries in that range. " +
      "Errors: 'forbidden' if caller lacks access to student_id; 'not_found' if student_id does not exist; 'needs_clarification' if student_id is omitted by a caller with multiple students; 'invalid_request' for invalid YYYY-MM-DD dates or if from > to.",
    parameters: {
      type: "object",
      properties: {
        student_id: {
          type: "string",
          description: "Target student ID (e.g. 'ST012').",
        },
        from: {
          type: "string",
          description: "Optional inclusive start date in YYYY-MM-DD format.",
        },
        to: {
          type: "string",
          description: "Optional inclusive end date in YYYY-MM-DD format.",
        },
      },
      required: ["student_id"],
      additionalProperties: false,
    },
  },
  {
    name: "search_faqs",
    description:
      "Search Alcovia program FAQs and operational policies by keyword or question. " +
      "Always prefers the most recently updated policy when entries have been superseded, and returns an empty list if no FAQ matches strongly enough (do not guess unverified policies). " +
      "Privacy: internal coach-only policies (e.g. retention discounts, escalation SLA) are returned ONLY when role='coach' and are excluded for 'teen' and 'parent' callers. " +
      "Errors: 'forbidden' if caller_id/role is invalid; 'invalid_request' if query is missing or blank.",
    parameters: {
      type: "object",
      properties: {
        query: {
          type: "string",
          description: "Non-empty search query or question (e.g. 'how long is a mentor session').",
        },
      },
      required: ["query"],
      additionalProperties: false,
    },
  },
  {
    name: "reschedule_session",
    description:
      "Move an upcoming scheduled session to a new ISO-8601 datetime (Asia/Kolkata +05:30). " +
      "Enforces all program scheduling policies in code: (1) caller must be authorized for the session's student; (2) student must be active (not paused); (3) session must be 'scheduled' and in the future (not past or cancelled/completed); (4) at least 12 hours' notice from current program time for both the original session and the requested new_datetime; (5) maximum 3 reschedules per student per calendar month; (6) no sessions during winter break (30 December through 3 January inclusive); (7) no time overlap with another active session for the same mentor or student. " +
      "Persists the updated start time (visible in subsequent list_sessions calls) and appends to actions_log.jsonl. " +
      "If blocked by notice period, winter break, or monthly cap, explain the policy and offer escalate_to_coach if an exception is needed. " +
      "Errors: 'forbidden' if caller lacks access to the session's student; 'not_found' if session_id does not exist; 'needs_clarification' if session_id is omitted with multiple upcoming sessions or new_datetime lacks a specific time; 'invalid_request' when a policy constraint or validation fails.",
    parameters: {
      type: "object",
      properties: {
        session_id: {
          type: "string",
          description: "ID of the scheduled upcoming session to reschedule (e.g. 'S005').",
        },
        new_datetime: {
          type: "string",
          description: "New session start time as ISO-8601 datetime with timezone (e.g. '2026-12-28T17:30:00+05:30'). Bare local times default to +05:30.",
        },
      },
      required: ["session_id", "new_datetime"],
      additionalProperties: false,
    },
  },
  {
    name: "escalate_to_coach",
    description:
      "Create an actionable follow-up task assigned to the student's designated guidance coach and log it to actions_log.jsonl. " +
      "Use when a request requires human coach intervention (e.g. mentor change, program pause, refund/billing exception, scheduling exception inside the 12-hour notice window, or student wellbeing/support concerns). " +
      "Errors: 'forbidden' if caller lacks access to student_id; 'not_found' if student_id does not exist; 'needs_clarification' if student_id is omitted by a caller with multiple students; 'invalid_request' if reason or summary is missing or blank.",
    parameters: {
      type: "object",
      properties: {
        student_id: {
          type: "string",
          description: "Target student ID (e.g. 'ST009').",
        },
        reason: {
          type: "string",
          description: "Short machine/human-friendly category (e.g. 'mentor_change', 'program_pause', 'reschedule_exception', 'billing_or_refund', 'other').",
        },
        summary: {
          type: "string",
          description: "Clear factual summary of the request, context, and preferences for the coach.",
        },
      },
      required: ["student_id", "reason", "summary"],
      additionalProperties: false,
    },
  },
  {
    name: "log_feedback",
    description:
      "Record feedback or a complaint about a session, workshop, mentor, or the program for a student and append it to actions_log.jsonl. " +
      "Errors: 'forbidden' if caller lacks access to student_id; 'not_found' if student_id does not exist; 'needs_clarification' if student_id is omitted by a caller with multiple students; 'invalid_request' if text is missing or blank.",
    parameters: {
      type: "object",
      properties: {
        student_id: {
          type: "string",
          description: "Target student ID (e.g. 'ST010').",
        },
        text: {
          type: "string",
          description: "Non-empty feedback or complaint text.",
        },
      },
      required: ["student_id", "text"],
      additionalProperties: false,
    },
  },
];

module.exports = { TOOL_DEFINITIONS };
