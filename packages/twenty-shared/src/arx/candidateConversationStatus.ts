// The candidate chat's view of where a conversation stands. One list drives
// the field options, the classifier, the UI labels and what the recruiter
// agent is told. The field's select options are keyed by value, so a value that
// is renamed or removed must be added to RETIRED_CANDIDATE_CONVERSATION_STATUSES
// on the server: the metadata sync uses that map to carry stored rows over.

export type CandidateConversationStatusGroup =
  | 'not_started'
  | 'awaiting_reply'
  | 'in_progress'
  | 'needs_recruiter'
  | 'interview'
  | 'closed';

// none: no message to the recruiter agent. note: one line in the project
// thread. turn: the agent is woken to act or tell the recruiter.
export type CandidateConversationStatusAttention = 'none' | 'note' | 'turn';

export type CandidateConversationStatusDefinition = {
  value: string;
  label: string;
  color: string;
  group: CandidateConversationStatusGroup;
  // How far along the conversation is; a classifier result never moves a
  // conversation back past a status the system set
  rank: number;
  // Closed for good: the chat should not carry on
  isTerminal: boolean;
  // Set by code from a hard fact (a booking, a video submission), not
  // inferred from the transcript
  isSystemSet: boolean;
  // The transcript classifier may return it
  isClassifiable: boolean;
  attention: CandidateConversationStatusAttention;
  // When to use it, for the classifier and the agent
  description: string;
};

export const CANDIDATE_CONVERSATION_STATUS_DEFINITIONS = [
  {
    value: 'ONLY_ADDED_NO_CONVERSATION',
    label: 'No Conversation',
    color: 'gray',
    group: 'not_started',
    rank: 0,
    isTerminal: false,
    isSystemSet: false,
    isClassifiable: true,
    attention: 'none',
    description:
      'No messages yet, or only greetings with nothing asked or answered.',
  },
  {
    value: 'CONVERSATION_STARTED_HAS_NOT_RESPONDED',
    label: 'No Response',
    color: 'yellow',
    group: 'awaiting_reply',
    rank: 10,
    isTerminal: false,
    isSystemSet: false,
    isClassifiable: true,
    attention: 'none',
    description:
      'We sent the opening message or the JD; the candidate has not replied since.',
  },
  {
    value: 'CANDIDATE_ASKED_TO_CONNECT_LATER',
    label: 'Asked to Connect Later',
    color: 'sky',
    group: 'awaiting_reply',
    rank: 25,
    isTerminal: false,
    isSystemSet: false,
    isClassifiable: true,
    attention: 'note',
    description:
      'The candidate is busy or travelling and asked to be contacted later ("call me next week"), without saying no.',
  },
  {
    value: 'CANDIDATE_IS_KEEN_TO_CHAT',
    label: 'Interested Screening Pending',
    color: 'green',
    group: 'in_progress',
    rank: 30,
    isTerminal: false,
    isSystemSet: false,
    isClassifiable: true,
    attention: 'note',
    description:
      'The candidate said they are interested, but the screening questions (CTC, notice period, experience…) are not yet asked or not yet all answered. Also use it when they answer the rest but will not share salary in chat (e.g. "can discuss on a call").',
  },
  {
    value: 'STOPPED_RESPONDING_ON_QUESTIONS',
    label: 'Stopped Responding Mid-Screening',
    color: 'orange',
    group: 'awaiting_reply',
    rank: 35,
    isTerminal: false,
    isSystemSet: false,
    isClassifiable: true,
    attention: 'note',
    description:
      'The candidate answered some screening questions, then went quiet.',
  },
  {
    value: 'CANDIDATE_HAS_QUESTION_FOR_RECRUITER',
    label: 'Question for Recruiter',
    color: 'purple',
    group: 'needs_recruiter',
    rank: 45,
    isTerminal: false,
    isSystemSet: false,
    isClassifiable: true,
    attention: 'turn',
    description:
      'The candidate asked something only the recruiter or the client can answer (salary approval, client policy, buyout…) and is waiting for that answer.',
  },
  {
    value: 'CANDIDATE_HAS_FOLLOWED_UP_TO_SETUP_CHAT',
    label: 'Wants to Talk',
    color: 'turquoise',
    group: 'needs_recruiter',
    rank: 50,
    isTerminal: false,
    isSystemSet: false,
    isClassifiable: true,
    attention: 'turn',
    description:
      'The candidate asked for a call, next steps or a meeting time, or chased us for an update.',
  },
  {
    value: 'SCREENING_COMPLETE',
    label: 'Screening Complete',
    color: 'blue',
    group: 'needs_recruiter',
    rank: 60,
    isTerminal: false,
    isSystemSet: false,
    isClassifiable: true,
    attention: 'turn',
    description:
      'Screening questions were asked AND answered (salary included) and the candidate fits the brief. The recruiter decides the next step: CV to client, interview, or reject. Never use it when only interest was expressed.',
  },
  {
    value: 'VIDEO_INTERVIEW_SHARED',
    label: 'Video Interview Sent',
    color: 'sky',
    group: 'interview',
    rank: 65,
    isTerminal: false,
    isSystemSet: true,
    isClassifiable: true,
    attention: 'note',
    description:
      'The video interview link was sent; the candidate has not completed it yet.',
  },
  {
    value: 'VIDEO_INTERVIEW_COMPLETED',
    label: 'Video Interview Done',
    color: 'green',
    group: 'interview',
    rank: 70,
    isTerminal: false,
    isSystemSet: true,
    isClassifiable: false,
    attention: 'turn',
    description:
      'The candidate submitted the video interview. Set by the system on submission.',
  },
  {
    value: 'INTERVIEW_SLOTS_SHARED',
    label: 'Interview Slots Shared',
    color: 'sky',
    group: 'interview',
    rank: 75,
    isTerminal: false,
    isSystemSet: true,
    isClassifiable: true,
    attention: 'note',
    description:
      'Interview times were offered; the candidate has not picked one yet.',
  },
  {
    value: 'INTERVIEW_RESCHEDULE_REQUESTED',
    label: 'Reschedule Requested',
    color: 'orange',
    group: 'interview',
    rank: 78,
    isTerminal: false,
    isSystemSet: false,
    isClassifiable: true,
    attention: 'turn',
    description:
      'The candidate cannot make the booked or offered time and asked for another.',
  },
  {
    value: 'INTERVIEW_SCHEDULED',
    label: 'Interview Time Confirmed',
    color: 'green',
    group: 'interview',
    rank: 80,
    isTerminal: false,
    isSystemSet: true,
    isClassifiable: true,
    attention: 'turn',
    description:
      'The candidate confirmed an interview time, with the recruiter or the client. The booked slot says which when it is known.',
  },
  {
    value: 'CONVERSATION_CLOSED',
    label: 'Closed',
    color: 'red',
    group: 'closed',
    rank: 95,
    isTerminal: true,
    isSystemSet: false,
    isClassifiable: true,
    attention: 'note',
    description:
      "The conversation is over for this role: the candidate said no, clearly will not move to the job location, or their salary is outside the project's range (see the project's instructions). rejectionReason says why in detail.",
  },
  {
    value: 'WRONG_CONTACT',
    label: 'Wrong Number / Person',
    color: 'gray',
    group: 'closed',
    rank: 96,
    isTerminal: true,
    isSystemSet: false,
    isClassifiable: true,
    attention: 'note',
    description:
      'The person says they are not the candidate, or the number belongs to someone else.',
  },
  {
    value: 'CANDIDATE_OPTED_OUT',
    label: 'Do Not Contact',
    color: 'red',
    group: 'closed',
    rank: 100,
    isTerminal: true,
    isSystemSet: false,
    isClassifiable: true,
    attention: 'note',
    description:
      'The candidate asked us to stop messaging them (not just this role). The chat is stopped.',
  },
] as const satisfies readonly CandidateConversationStatusDefinition[];

export type CandidateConversationStatus =
  (typeof CANDIDATE_CONVERSATION_STATUS_DEFINITIONS)[number]['value'];

export const CANDIDATE_CONVERSATION_STATUS_VALUES =
  CANDIDATE_CONVERSATION_STATUS_DEFINITIONS.map(
    (definition) => definition.value,
  ) as [CandidateConversationStatus, ...CandidateConversationStatus[]];

export const CLASSIFIABLE_CANDIDATE_CONVERSATION_STATUS_VALUES =
  CANDIDATE_CONVERSATION_STATUS_DEFINITIONS.filter(
    (definition) => definition.isClassifiable,
  ).map((definition) => definition.value) as [
    CandidateConversationStatus,
    ...CandidateConversationStatus[],
  ];

export const DEFAULT_CANDIDATE_CONVERSATION_STATUS: CandidateConversationStatus =
  'ONLY_ADDED_NO_CONVERSATION';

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

// The status to store when the transcript classifier proposes one. Hard facts
// win over inference: an open question for the recruiter and a booked
// interview hold until the conversation closes or moves past them.
//
// A status the recruiter set by hand is also a fact. The classifier rereads
// the transcript and would otherwise undo a correction on its next pass, so a
// recruiter status holds until the candidate speaks again (hasNewCandidateMessage).
export const resolveNextCandidateConversationStatus = ({
  current,
  proposed,
  hasOpenRecruiterQuestion = false,
  hasBookedInterview = false,
  currentStatusSource = null,
  hasNewCandidateMessage = false,
}: {
  current: string | null | undefined;
  proposed: string | null | undefined;
  hasOpenRecruiterQuestion?: boolean;
  hasBookedInterview?: boolean;
  currentStatusSource?: string | null;
  hasNewCandidateMessage?: boolean;
}): CandidateConversationStatus => {
  const currentDefinition = getCandidateConversationStatusDefinition(current);
  const proposedDefinition = getCandidateConversationStatusDefinition(proposed);

  if (!proposedDefinition) {
    return (currentDefinition?.value ??
      DEFAULT_CANDIDATE_CONVERSATION_STATUS) as CandidateConversationStatus;
  }

  if (proposedDefinition.isTerminal) {
    return proposedDefinition.value as CandidateConversationStatus;
  }

  // A recruiter correction outranks the classifier until the candidate speaks
  if (
    currentStatusSource === 'recruiter' &&
    !hasNewCandidateMessage &&
    currentDefinition
  ) {
    return currentDefinition.value as CandidateConversationStatus;
  }

  if (hasOpenRecruiterQuestion) {
    return 'CANDIDATE_HAS_QUESTION_FOR_RECRUITER';
  }

  const interviewScheduledRank =
    getCandidateConversationStatusDefinition('INTERVIEW_SCHEDULED')?.rank ?? 0;

  if (
    hasBookedInterview &&
    proposedDefinition.rank < interviewScheduledRank &&
    proposedDefinition.value !== 'INTERVIEW_RESCHEDULE_REQUESTED'
  ) {
    return 'INTERVIEW_SCHEDULED';
  }

  // The classifier rereads the whole chat and can miss a system fact (a
  // video submitted outside the chat); it may not move back past it
  if (
    currentDefinition?.isSystemSet &&
    proposedDefinition.rank < currentDefinition.rank &&
    proposedDefinition.group !== 'needs_recruiter' &&
    proposedDefinition.value !== 'INTERVIEW_RESCHEDULE_REQUESTED' &&
    proposedDefinition.value !== 'CANDIDATE_ASKED_TO_CONNECT_LATER'
  ) {
    return currentDefinition.value as CandidateConversationStatus;
  }

  return proposedDefinition.value as CandidateConversationStatus;
};

// The status list as prompt text, for the classifier and the recruiter agent
export const buildCandidateConversationStatusGlossary = ({
  classifiableOnly = false,
}: { classifiableOnly?: boolean } = {}): string =>
  CANDIDATE_CONVERSATION_STATUS_DEFINITIONS.filter(
    (definition) => !classifiableOnly || definition.isClassifiable,
  )
    .map(
      (definition) =>
        `- ${definition.value} (${definition.label}): ${definition.description}`,
    )
    .join('\n');
