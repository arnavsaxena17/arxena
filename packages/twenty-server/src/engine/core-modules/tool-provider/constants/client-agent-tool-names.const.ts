// The client agent's tools (ClientAgentToolProvider). Listed here so the
// client-lane allowlist in chat-execution can be checked without building the
// tool set.
export const CLIENT_AGENT_TOOL_NAMES = [
  'get_project_progress',
  'list_shortlisted_candidates',
  'get_candidate_summary',
  'share_requirement',
  'update_project_requirements',
  'attach_jd_to_project',
  'give_candidate_feedback',
  'request_more_candidates',
  'send_client_file',
] as const;

export type ClientAgentToolName = (typeof CLIENT_AGENT_TOOL_NAMES)[number];
