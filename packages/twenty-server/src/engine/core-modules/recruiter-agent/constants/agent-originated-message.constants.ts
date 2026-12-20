// A message the agent wrote into a thread on its own, rather than one the
// recruiter typed. The prefix is how the queued-message drain knows a promoted
// message still has to be delivered to the recruiter's WhatsApp: a queued
// message runs in a stream job that has no delivery attached.
export const CANDIDATE_NEWS_PREFIX = 'Candidate update:';
export const SCHEDULED_TASK_PREFIX = 'Scheduled task:';
export const PROJECT_HANDOVER_PREFIX = 'Handover from desk:';

const AGENT_ORIGINATED_PREFIXES = [
  CANDIDATE_NEWS_PREFIX,
  SCHEDULED_TASK_PREFIX,
  PROJECT_HANDOVER_PREFIX,
];

export const isAgentOriginatedMessage = (text: string): boolean =>
  AGENT_ORIGINATED_PREFIXES.some((prefix) => text.startsWith(prefix));
