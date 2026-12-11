// The recruiter agent's tools (RecruiterAgentToolProvider). Listed here so
// skill content checks know them without building the tool set.
export const RECRUITER_AGENT_TOOL_NAMES = [
  'focus_project',
  'start_candidate_stage',
  'stop_candidate_chats',
  'set_candidate_conversation_status',
  'plan_hiring_funnel',
  'get_hiring_plan_progress',
  'answer_candidate_question',
] as const;

export type RecruiterAgentToolName =
  (typeof RECRUITER_AGENT_TOOL_NAMES)[number];
