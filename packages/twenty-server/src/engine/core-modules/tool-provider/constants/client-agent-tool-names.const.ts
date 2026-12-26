// The client agent's tools (ClientAgentToolProvider). Listed here so the
// client-lane allowlist in chat-execution can be checked without building the
// tool set.
export const CLIENT_AGENT_TOOL_NAMES = [
  'get_job_status',
  'list_shortlisted_candidates',
  'get_candidate_summary',
  'share_requirement',
  'attach_jd_to_project',
  'give_candidate_feedback',
  'pass_to_recruiter',
  'set_reminder',
  'send_client_file',
  'get_agreement_status',
  'find_company_details',
  'send_service_agreement',
  'record_signed_agreement',
  'request_agreement_change',
] as const;

export type ClientAgentToolName = (typeof CLIENT_AGENT_TOOL_NAMES)[number];
