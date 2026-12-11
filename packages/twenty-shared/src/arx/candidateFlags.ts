import type { chatControlType } from './ArxChatTypes';

export const CANDIDATE_BOOLEAN_FLAG_KEYS = [
  'isProfilePurchased',
  'engagementStatus',
  'startChat',
  'startChatCompleted',
  'startVideoInterviewChat',
  'startVideoInterviewChatCompleted',
  'startMeetingSchedulingChat',
  'startMeetingSchedulingChatCompleted',
  'stopChat',
  'startOutreach',
  'stopOutreach',
] as const;

export type CandidateBooleanFlagKey =
  (typeof CANDIDATE_BOOLEAN_FLAG_KEYS)[number];

export const CANDIDATE_CHAT_START_CONTROL_FIELDS = [
  'startChat',
  'startVideoInterviewChat',
  'startMeetingSchedulingChat',
] as const satisfies readonly CandidateBooleanFlagKey[];

export type CandidateChatStartControlField =
  (typeof CANDIDATE_CHAT_START_CONTROL_FIELDS)[number];

// A follow-up the candidate lane owes this candidate. Each entry has its own
// delayed job; the job re-checks this list when it fires.
export const CANDIDATE_WAKE_UP_KINDS = [
  'nudge_no_reply',
  'chase_screening_question',
  'interview_reminder_night_before',
  'interview_reminder_1h',
  'awaiting_human_holding',
] as const;

export type CandidateWakeUpKind = (typeof CANDIDATE_WAKE_UP_KINDS)[number];

export type CandidateWakeUp = {
  kind: CandidateWakeUpKind;
  // ISO time the wake-up fires
  at: string;
  // ISO time it was scheduled; a candidate reply after this cancels a nudge
  scheduledAt: string;
  // The chat stage it belongs to; a stage change cancels it
  stage?: string | null;
  note?: string | null;
};

// A question only the recruiter or client can answer. The candidate got a
// holding reply; the main agent answers through answer_candidate_question.
export type CandidateAwaitingHuman = {
  state: 'awaiting_human';
  question: string;
  askedAt: string;
  // The conversation status before the question, restored once answered
  previousConversationStatus?: string | null;
};

export type CandidateInterviewSlot = {
  // ISO start and end, with the zone the recruiter gave them in
  start: string;
  end: string;
  timeZone: string;
};

// D6: the slots offered to this candidate in one scheduling round. Which slots
// are taken is read across the project's candidates (bookedSlot), so two
// candidates never get the same one.
export type CandidateInterviewRound = {
  roundId: string;
  slots: CandidateInterviewSlot[];
};

export type CandidateBookedSlot = CandidateInterviewSlot & {
  roundId: string | null;
  bookedAt: string;
};

export type CandidateFlags = {
  isProfilePurchased?: boolean;
  engagementStatus?: boolean;
  startChat?: boolean;
  startChatCompleted?: boolean;
  startVideoInterviewChat?: boolean;
  startVideoInterviewChatCompleted?: boolean;
  startMeetingSchedulingChat?: boolean;
  startMeetingSchedulingChatCompleted?: boolean;
  stopChat?: boolean;
  startOutreach?: boolean;
  stopOutreach?: boolean;
  lastEngagementChatControl?: chatControlType | null;
  wakeUps?: CandidateWakeUp[];
  awaitingHuman?: CandidateAwaitingHuman | null;
  interviewRound?: CandidateInterviewRound | null;
  bookedSlot?: CandidateBookedSlot | null;
};

export type CandidateWithFlags = {
  candidateFlags?: CandidateFlags | null;
};

export type CandidateFlagFilterOperator = {
  eq?: boolean | string | null;
};

export type CandidateFlagFilterSpec = Record<
  string,
  CandidateFlagFilterOperator | undefined
>;

const DEFAULT_CANDIDATE_FLAGS: CandidateFlags = {
  isProfilePurchased: false,
  engagementStatus: false,
  startChat: false,
  startChatCompleted: false,
  startVideoInterviewChat: false,
  startVideoInterviewChatCompleted: false,
  startMeetingSchedulingChat: false,
  startMeetingSchedulingChatCompleted: false,
  stopChat: false,
  startOutreach: false,
  stopOutreach: false,
  lastEngagementChatControl: null,
};

const readBooleanFlag = (value: unknown): boolean | undefined => {
  if (value === true || value === 'true') {
    return true;
  }

  if (value === false || value === 'false' || value === null || value === '') {
    return false;
  }

  return undefined;
};

export const parseCandidateFlags = (
  value: unknown,
): CandidateFlags | null => {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return null;
  }

  const record = value as Record<string, unknown>;
  const flags: CandidateFlags = {};

  for (const key of CANDIDATE_BOOLEAN_FLAG_KEYS) {
    const parsed = readBooleanFlag(record[key]);

    if (parsed !== undefined) {
      flags[key] = parsed;
    }
  }

  if ('lastEngagementChatControl' in record) {
    flags.lastEngagementChatControl =
      typeof record.lastEngagementChatControl === 'string' &&
      record.lastEngagementChatControl.length > 0
        ? (record.lastEngagementChatControl as chatControlType)
        : null;
  }

  if (Array.isArray(record.wakeUps)) {
    flags.wakeUps = record.wakeUps.filter(isCandidateWakeUp);
  }

  if ('awaitingHuman' in record) {
    flags.awaitingHuman = isCandidateAwaitingHuman(record.awaitingHuman)
      ? record.awaitingHuman
      : null;
  }

  if ('interviewRound' in record) {
    flags.interviewRound = isCandidateInterviewRound(record.interviewRound)
      ? record.interviewRound
      : null;
  }

  if ('bookedSlot' in record) {
    flags.bookedSlot = isCandidateBookedSlot(record.bookedSlot)
      ? record.bookedSlot
      : null;
  }

  return flags;
};

const isCandidateInterviewSlot = (
  value: unknown,
): value is CandidateInterviewSlot => {
  if (!value || typeof value !== 'object') {
    return false;
  }

  const entry = value as Record<string, unknown>;

  return (
    typeof entry.start === 'string' &&
    typeof entry.end === 'string' &&
    typeof entry.timeZone === 'string'
  );
};

const isCandidateInterviewRound = (
  value: unknown,
): value is CandidateInterviewRound => {
  if (!value || typeof value !== 'object') {
    return false;
  }

  const entry = value as Record<string, unknown>;

  return (
    typeof entry.roundId === 'string' &&
    Array.isArray(entry.slots) &&
    entry.slots.every(isCandidateInterviewSlot)
  );
};

const isCandidateBookedSlot = (value: unknown): value is CandidateBookedSlot =>
  isCandidateInterviewSlot(value) &&
  typeof (value as Record<string, unknown>).bookedAt === 'string';

const isCandidateWakeUp = (value: unknown): value is CandidateWakeUp => {
  if (!value || typeof value !== 'object') {
    return false;
  }

  const entry = value as Record<string, unknown>;

  return (
    typeof entry.kind === 'string' &&
    (CANDIDATE_WAKE_UP_KINDS as readonly string[]).includes(entry.kind) &&
    typeof entry.at === 'string' &&
    typeof entry.scheduledAt === 'string'
  );
};

const isCandidateAwaitingHuman = (
  value: unknown,
): value is CandidateAwaitingHuman => {
  if (!value || typeof value !== 'object') {
    return false;
  }

  const entry = value as Record<string, unknown>;

  return (
    entry.state === 'awaiting_human' &&
    typeof entry.question === 'string' &&
    typeof entry.askedAt === 'string'
  );
};

export const resolveCandidateFlags = (
  candidate: CandidateWithFlags | null | undefined,
): CandidateFlags => ({
  ...DEFAULT_CANDIDATE_FLAGS,
  ...parseCandidateFlags(candidate?.candidateFlags),
});

export const getCandidateFlag = (
  candidate: CandidateWithFlags | CandidateFlags | null | undefined,
  key: CandidateBooleanFlagKey,
): boolean => {
  const flags =
    candidate && 'candidateFlags' in candidate
      ? resolveCandidateFlags(candidate)
      : {
          ...DEFAULT_CANDIDATE_FLAGS,
          ...parseCandidateFlags(candidate),
        };

  return flags[key] ?? false;
};

export const getCandidateLastEngagementChatControl = (
  candidate: CandidateWithFlags | null | undefined,
): chatControlType | null =>
  resolveCandidateFlags(candidate).lastEngagementChatControl ?? null;

export const isCandidateFlagTrue = (
  candidate: CandidateWithFlags | null | undefined,
  key: CandidateBooleanFlagKey,
): boolean => getCandidateFlag(candidate, key) === true;

export const mergeCandidateFlags = (
  existing: CandidateFlags | null | undefined,
  patch: Partial<CandidateFlags>,
): CandidateFlags => ({
  ...DEFAULT_CANDIDATE_FLAGS,
  ...parseCandidateFlags(existing),
  ...patch,
});

export const buildCandidateFlagsUpdate = ({
  existingFlags,
  patch,
}: {
  existingFlags: unknown;
  patch: Partial<CandidateFlags>;
}): { candidateFlags: CandidateFlags } => ({
  candidateFlags: mergeCandidateFlags(parseCandidateFlags(existingFlags), patch),
});

export const buildCandidateFlagsPatchUpdate = (
  candidate: CandidateWithFlags | null | undefined,
  patch: Partial<CandidateFlags>,
): { candidateFlags: CandidateFlags } =>
  buildCandidateFlagsUpdate({
    existingFlags: candidate?.candidateFlags,
    patch,
  });

export const flattenCandidateFlags = <TCandidate extends CandidateWithFlags>(
  candidate: TCandidate,
): TCandidate & CandidateFlags => {
  const flags = resolveCandidateFlags(candidate);

  return {
    ...candidate,
    ...flags,
  };
};

const normalizeFilterValue = (value: unknown): boolean | string | null => {
  if (value === true || value === 'true') {
    return true;
  }

  if (value === false || value === 'false' || value === '' || value === null) {
    return false;
  }

  if (typeof value === 'string') {
    return value;
  }

  return null;
};

export const matchesCandidateFlagFilter = (
  candidate: CandidateWithFlags | null | undefined,
  filterSpec: CandidateFlagFilterSpec,
): boolean => {
  const flags = resolveCandidateFlags(candidate);

  return Object.entries(filterSpec).every(([fieldName, operator]) => {
    if (!operator || typeof operator !== 'object') {
      return true;
    }

    const expected = normalizeFilterValue(operator.eq);

    if (fieldName === 'lastEngagementChatControl') {
      const actual = flags.lastEngagementChatControl ?? null;

      return actual === expected;
    }

    const actual = flags[fieldName as CandidateBooleanFlagKey] ?? false;

    return actual === expected;
  });
};

export const matchesCandidateFlagFilters = (
  candidate: CandidateWithFlags | null | undefined,
  filterSpecs: CandidateFlagFilterSpec[],
): boolean =>
  filterSpecs.some((filterSpec) =>
    matchesCandidateFlagFilter(candidate, filterSpec),
  );

export const detectChatControlStarts = (
  before: unknown,
  after: unknown,
): CandidateChatStartControlField[] => {
  const beforeFlags = resolveCandidateFlags({ candidateFlags: parseCandidateFlags(before) });
  const afterFlags = resolveCandidateFlags({ candidateFlags: parseCandidateFlags(after) });

  return CANDIDATE_CHAT_START_CONTROL_FIELDS.filter((fieldName) => {
    const wasOff = beforeFlags[fieldName] !== true;
    const isOn = afterFlags[fieldName] === true;

    return wasOff && isOn;
  });
};

export const getCandidateChatControlValue = (
  candidate: CandidateWithFlags | null | undefined,
  chatControlTypeValue: string,
): boolean => {
  if (
    !CANDIDATE_BOOLEAN_FLAG_KEYS.includes(
      chatControlTypeValue as CandidateBooleanFlagKey,
    )
  ) {
    return false;
  }

  return getCandidateFlag(
    candidate,
    chatControlTypeValue as CandidateBooleanFlagKey,
  );
};

export const isChatControlCompleted = (
  candidate: CandidateWithFlags | null | undefined,
  chatControlTypeValue: string,
): boolean =>
  getCandidateFlag(
    candidate,
    `${chatControlTypeValue}Completed` as CandidateBooleanFlagKey,
  );
