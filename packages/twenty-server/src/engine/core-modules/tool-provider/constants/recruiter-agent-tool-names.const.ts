// The recruiter agent's tools (RecruiterAgentToolProvider). Listed here so
// skill content checks know them without building the tool set.
export const RECRUITER_AGENT_TOOL_NAMES = [
  'get_job_status',
  'set_candidate_guidance',
  'focus_project',
  'start_candidate_stage',
  'stop_candidate_chats',
  'set_candidate_conversation_status',
  'set_candidate_messaging_channel',
  'plan_hiring_funnel',
  'get_hiring_plan_progress',
  'message_candidate_chat',
  'generate_screening_plan',
  'rescore_candidates_from_screening',
  'get_candidate_lane_state',
  'get_lane_turn_status',
  'send_candidate_chat',
  'cancel_candidate_stage',
  'set_reminder',
  'ask_decision',
  'message_client',
  'get_client_project_state',
  'share_document',
  'save_candidate_cv',
  'list_documents',
  'record_candidate_stage',
  'notify_recruiter',
  'read_attachment_text',
  'close_position',
  'find_company_details',
  'generate_shortlist',
  'generate_service_agreement',
  'send_service_agreement',
  'set_agreement_status',
] as const;

export type RecruiterAgentToolName =
  (typeof RECRUITER_AGENT_TOOL_NAMES)[number];
