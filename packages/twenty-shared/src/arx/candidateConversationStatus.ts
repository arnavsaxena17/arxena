// Where a conversation stands. What exactly is going on goes in the note next to
// it (candidateFlags.statusNote), not in more statuses. One list drives
// the field options, the status tools, the UI labels and what the recruiter
// agent is told. The list runs from the start of a conversation to its end, and
// that order is only for display. The field's select options are keyed by value, so a value that
// is renamed or removed must be added to RETIRED_CANDIDATE_CONVERSATION_STATUSES
// on the server: the metadata sync uses that map to carry stored rows over.

export type CandidateConversationStatusGroup =
  | 'not_started'
  | 'awaiting_reply'
  | 'in_progress'
  | 'needs_recruiter'
  | 'interview'
  | 'closed';

export type CandidateConversationStatusDefinition = {
  value: string;
  label: string;
  color: string;
  group: CandidateConversationStatusGroup;
  // Closed for good: the chat should not carry on
  isTerminal: boolean;
  // When to use it, for the agents that set it
  description: string;
};

export const CANDIDATE_CONVERSATION_STATUS_DEFINITIONS = [
  {
    value: 'NOT_CONTACTED',
    label: 'Not Contacted',
    color: 'gray',
    group: 'not_started',
    isTerminal: false,
    description:
      'No message has gone to them yet.',
  },
  {
    value: 'WAITING',
    label: 'Waiting for Reply',
    color: 'yellow',
    group: 'awaiting_reply',
    isTerminal: false,
    description:
      'We wrote last and they have not replied, or they asked to be contacted later.',
  },
  {
    value: 'TALKING',
    label: 'Talking',
    color: 'green',
    group: 'in_progress',
    isTerminal: false,
    description:
      'They replied and are interested or still deciding.',
  },
  {
    value: 'NEEDS_RECRUITER',
    label: 'Needs Recruiter',
    color: 'purple',
    group: 'needs_recruiter',
    isTerminal: false,
    description:
      'The recruiter has to act next: answer a question, call them, or decide now that the questions are answered.',
  },
  {
    value: 'INTERVIEW',
    label: 'Interview',
    color: 'blue',
    group: 'interview',
    isTerminal: false,
    description:
      'An interview or video interview is being arranged, is booked or is done. The note says which.',
  },
  {
    value: 'CLOSED',
    label: 'Closed',
    color: 'red',
    group: 'closed',
    isTerminal: true,
    description:
      'The conversation is over for this role, by their choice or because something ruled it out.',
  },
  {
    value: 'WRONG_CONTACT',
    label: 'Wrong Number / Person',
    color: 'gray',
    group: 'closed',
    isTerminal: true,
    description:
      'They say they are not the candidate, or the number belongs to someone else. All messages stop.',
  },
  {
    value: 'CANDIDATE_OPTED_OUT',
    label: 'Do Not Contact',
    color: 'red',
    group: 'closed',
    isTerminal: true,
    description:
      'They asked us to stop messaging them, not just about this role. All messages stop.',
  },
] as const satisfies readonly CandidateConversationStatusDefinition[];

export type CandidateConversationStatus =
  (typeof CANDIDATE_CONVERSATION_STATUS_DEFINITIONS)[number]['value'];

export const CANDIDATE_CONVERSATION_STATUS_VALUES =
  CANDIDATE_CONVERSATION_STATUS_DEFINITIONS.map(
    (definition) => definition.value,
  ) as [CandidateConversationStatus, ...CandidateConversationStatus[]];

export const DEFAULT_CANDIDATE_CONVERSATION_STATUS: CandidateConversationStatus =
  'NOT_CONTACTED';

export const CANDIDATE_CONVERSATION_STATUS_LABELS: Record<string, string> =
  Object.fromEntries(
    CANDIDATE_CONVERSATION_STATUS_DEFINITIONS.map((definition) => [
      definition.value,
      definition.label,
    ]),
  );

const DEFINITIONS_BY_VALUE = new Map<
  string,
  CandidateConversationStatusDefinition
>(
  CANDIDATE_CONVERSATION_STATUS_DEFINITIONS.map((definition) => [
    definition.value,
    definition,
  ]),
);

export const isCandidateConversationStatus = (
  value: unknown,
): value is CandidateConversationStatus =>
  typeof value === 'string' && DEFINITIONS_BY_VALUE.has(value);

export const getCandidateConversationStatusDefinition = (
  value: string | null | undefined,
): CandidateConversationStatusDefinition | null =>
  typeof value === 'string' ? (DEFINITIONS_BY_VALUE.get(value) ?? null) : null;

// The status list as prompt text, for the agents that read or set a status
export const buildCandidateConversationStatusGlossary = (): string =>
  CANDIDATE_CONVERSATION_STATUS_DEFINITIONS.map(
    (definition) =>
      `- ${definition.value} (${definition.label}): ${definition.description}`,
  ).join('\n');
