// A message the agent wrote into a thread on its own, rather than one the
// recruiter typed. The prefix is how the queued-message drain knows a promoted
// message still has to be delivered to the recruiter's WhatsApp: a queued
// message runs in a stream job that has no delivery attached.
export const CANDIDATE_NEWS_PREFIX = 'Candidate update:';
export const CLIENT_NEWS_PREFIX = 'Client update:';
export const SCHEDULED_TASK_PREFIX = 'Scheduled task:';
export const PROJECT_REVIEW_PREFIX = 'Project review:';

// The agent's whole reply when it woke up and the recruiter needs to hear
// nothing. It stays in the thread and is not sent to WhatsApp.
export const NOTHING_TO_SEND = 'NOTHING_TO_SEND';

const AGENT_ORIGINATED_PREFIXES = [
  CANDIDATE_NEWS_PREFIX,
  CLIENT_NEWS_PREFIX,
  SCHEDULED_TASK_PREFIX,
  PROJECT_REVIEW_PREFIX,
];

export const isAgentOriginatedMessage = (text: string): boolean =>
  AGENT_ORIGINATED_PREFIXES.some((prefix) => text.startsWith(prefix));
