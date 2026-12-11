export const AGENT_INBOUND_MESSAGE_TYPE = 'agent_in';
export const AGENT_OUTBOUND_MESSAGE_TYPE = 'agent_out';
// Recruiter ↔ agent WhatsApp rows share chatMessage with candidate chats.
// Candidate code must skip them (E1): they have no candidate, and a recruiter
// testing with their own phone would otherwise match them by number.
export const AGENT_MESSAGE_TYPE_PREFIX = 'agent_';

export const EXCLUDE_AGENT_CHAT_MESSAGES_SQL = `COALESCE("_chatMessage"."typeOfMessage", '') NOT LIKE 'agent\\_%'`;
