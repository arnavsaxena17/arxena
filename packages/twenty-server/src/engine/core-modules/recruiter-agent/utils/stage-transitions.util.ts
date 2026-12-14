import { type CandidateFlags } from 'twenty-shared/arx';

// Which stage a conversation status closes, and what that means for the flags.
// This used to be one hardcoded rule: CONVERSATION_CLOSED_TO_BE_CONTACTED set
// startChatCompleted, and nothing else moved a stage. A candidate who said
// "I'm interested, let's book a call" without answering CTC/notice period never
// transitioned, because the only door was full screening.
export type StageTransition = {
  // The conversation status that triggers it
  when: string;
  // The stage that is finished by this status
  completes: string;
  // The stage the lane should move to, if any
  next?: string;
  // Extra flags to write with the transition
  flags?: Partial<CandidateFlags>;
};

export const DEFAULT_STAGE_TRANSITIONS: StageTransition[] = [
  {
    when: 'CONVERSATION_CLOSED_TO_BE_CONTACTED',
    completes: 'startChat',
    next: 'startMeetingSchedulingChat',
  },
  // A candidate who asks for a call has shown enough interest to be scheduled;
  // waiting for full screening loses them
  {
    when: 'CANDIDATE_HAS_FOLLOWED_UP_TO_SETUP_CHAT',
    completes: 'startChat',
    next: 'startMeetingSchedulingChat',
  },
  {
    when: 'CANDIDATE_OPTED_OUT',
    completes: 'startChat',
    flags: { stopChat: true, wakeUps: [] },
  },
  {
    when: 'WRONG_CONTACT',
    completes: 'startChat',
    flags: { stopChat: true, wakeUps: [] },
  },
];

// A project may override the table; anything it does not mention keeps the
// default, so a project that only adds one rule does not lose the rest.
export const resolveStageTransitions = (
  projectTransitions: unknown,
): StageTransition[] => {
  if (!Array.isArray(projectTransitions)) {
    return DEFAULT_STAGE_TRANSITIONS;
  }

  const parsed = projectTransitions.filter(
    (entry): entry is StageTransition =>
      !!entry &&
      typeof entry === 'object' &&
      typeof (entry as StageTransition).when === 'string' &&
      typeof (entry as StageTransition).completes === 'string',
  );

  if (parsed.length === 0) {
    return DEFAULT_STAGE_TRANSITIONS;
  }

  const overridden = new Set(parsed.map((entry) => entry.when));

  return [
    ...DEFAULT_STAGE_TRANSITIONS.filter((entry) => !overridden.has(entry.when)),
    ...parsed,
  ];
};

// The flags patch a status implies, or null when it moves nothing.
export const buildStageTransitionPatch = (
  status: string | null | undefined,
  transitions: StageTransition[] = DEFAULT_STAGE_TRANSITIONS,
): Partial<CandidateFlags> | null => {
  if (!status) {
    return null;
  }

  const transition = transitions.find((entry) => entry.when === status);

  if (!transition) {
    return null;
  }

  return {
    [`${transition.completes}Completed`]: true,
    ...(transition.flags ?? {}),
  } as Partial<CandidateFlags>;
};
