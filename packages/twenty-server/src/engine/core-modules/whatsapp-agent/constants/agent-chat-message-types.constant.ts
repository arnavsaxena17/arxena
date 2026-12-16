export const AGENT_INBOUND_MESSAGE_TYPE = 'agent_in';
export const AGENT_OUTBOUND_MESSAGE_TYPE = 'agent_out';
// Recruiter ↔ agent WhatsApp rows share chatMessage with candidate chats.
// Candidate code must skip them (E1): they have no candidate, and a recruiter
// testing with their own phone would otherwise match them by number.
export const AGENT_MESSAGE_TYPE_PREFIX = 'agent_';

// Client ↔ agent WhatsApp rows share chatMessage too. They have no candidate,
// so candidate lookups must skip them the same way.
export const CLIENT_INBOUND_MESSAGE_TYPE = 'client_in';
export const CLIENT_OUTBOUND_MESSAGE_TYPE = 'client_out';
export const CLIENT_MESSAGE_TYPE_PREFIX = 'client_';

export const EXCLUDE_AGENT_CHAT_MESSAGES_SQL = `COALESCE("_chatMessage"."typeOfMessage", '') NOT LIKE 'agent\\_%' AND COALESCE("_chatMessage"."typeOfMessage", '') NOT LIKE 'client\\_%'`;
