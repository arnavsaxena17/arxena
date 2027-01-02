import type { chatControlType } from './ArxChatTypes';
import { parseScreeningPlan, type ScreeningPlan } from './screeningPlan';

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
  'interview_reminder_night_before',
  'interview_reminder_1h',
  // A reminder set with set_reminder, with the instruction in `note`. The two
  // kinds keep the candidate chat's own (chat_follow_up) and the main agent's
  // (scheduled_action) apart, so neither replaces the other.
  'chat_follow_up',
  'scheduled_action',
] as const;

export type CandidateWakeUpKind = (typeof CANDIDATE_WAKE_UP_KINDS)[number];

export type CandidateWakeUp = {
  kind: CandidateWakeUpKind;
  // ISO time the wake-up fires
  at: string;
  // ISO time it was scheduled
  scheduledAt: string;
  note?: string | null;
};

// A lane turn the central agent asked for. The agent gets an id back at once
// and can ask what became of it, instead of assuming "queued" means "sent".
export type CandidateLaneTurn = {
  turnId: string;
  // The stage the turn runs
  stage: string;
  // Why the agent asked for it: a stage start, an answer relay, a wake-up
  reason: 'stage_start' | 'answer' | 'wake_up' | 'request_info';
  // ISO time the agent asked
  requestedAt: string;
  // queued: waiting for the lane. sent: the lane wrote a reply. failed: the
  // lane could not run it, with the reason.
  state: 'queued' | 'sent' | 'failed';
  // ISO time the state last moved
  updatedAt: string;
  // Set when state is failed
  error?: string | null;
  // ISO time a queued turn goes out, when it waits for the candidate's morning
  sendAfter?: string | null;
  // The message offers interview times, so the status moves once it is out
  sharesSlots?: boolean;
};

// How a follow-up is named when it is moved or closed
export const getCandidateWakeUpId = (
  wakeUp: Pick<CandidateWakeUp, 'kind' | 'at'>,
): string => `${wakeUp.kind}:${new Date(wakeUp.at).getTime()}`;

// A question only the recruiter or client can answer. The candidate got a
// holding reply; the main agent answers through message_candidate_chat.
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
export type CandidateInterviewWith = 'recruiter' | 'client';

export type CandidateInterviewRound = {
  roundId: string;
  slots: CandidateInterviewSlot[];
  interviewWith?: CandidateInterviewWith;
};

export type CandidateBookedSlot = CandidateInterviewSlot & {
  roundId: string | null;
  bookedAt: string;
  interviewWith?: CandidateInterviewWith;
};

// Who last wrote candConversationStatus: the candidate chat from what the
// candidate said, the system from a hard fact (a booking), or the recruiter,
// directly or through the main agent.
export type CandidateStatusSource = 'candidate_chat' | 'system' | 'recruiter';

// One screening answer as the candidate lane recorded it. The answer text also
// goes into otherFields under the question id, so the existing UI and the
// question/answer pairing keep working.
export type CandidateScreeningAnswer = {
  questionId: string;
  answer: string;
  recordedAt: string;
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
  // Screening answers the candidate chat saved, keyed by question id
  screeningAnswers?: CandidateScreeningAnswer[];
  // Questions written for this candidate alone; they replace the role's list
  screeningPlan?: ScreeningPlan | null;
  // The last few lane turns the agent asked for, newest last. Bounded so the
  // flag cannot grow without limit.
  laneTurns?: CandidateLaneTurn[];
  // What the main agent wants from this chat now, in its own words
  goal?: string | null;
  // What is going on behind candConversationStatus, in a line
  statusNote?: string | null;
  // Who last wrote candConversationStatus
  statusSource?: CandidateStatusSource | null;
  // ISO time the status was last written
  statusSetAt?: string | null;
  // ISO time a chat job last switched a stage on. A stage switched on without
  // this moving was switched on by hand and still needs its job.
  stageStartedAt?: string | null;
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

export const parseCandidateFlags = (value: unknown): CandidateFlags | null => {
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

  if (Array.isArray(record.screeningAnswers)) {
    flags.screeningAnswers = record.screeningAnswers.filter(
      isCandidateScreeningAnswer,
    );
  }

  if ('screeningPlan' in record) {
    flags.screeningPlan = parseScreeningPlan(record.screeningPlan);
  }

  if (Array.isArray(record.laneTurns)) {
    flags.laneTurns = record.laneTurns.filter(isCandidateLaneTurn);
  }

  if (
    record.statusSource === 'candidate_chat' ||
    record.statusSource === 'system' ||
    record.statusSource === 'recruiter'
  ) {
    flags.statusSource = record.statusSource;
  }

  if (typeof record.goal === 'string') {
    flags.goal = record.goal;
  }

  if (typeof record.statusNote === 'string') {
    flags.statusNote = record.statusNote;
  }

  if (typeof record.statusSetAt === 'string') {
    flags.statusSetAt = record.statusSetAt;
  }

  if (typeof record.stageStartedAt === 'string') {
    flags.stageStartedAt = record.stageStartedAt;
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

const isCandidateLaneTurn = (value: unknown): value is CandidateLaneTurn => {
  if (!value || typeof value !== 'object') {
    return false;
  }

  const entry = value as Record<string, unknown>;

  return (
    typeof entry.turnId === 'string' &&
    typeof entry.stage === 'string' &&
    (entry.reason === 'stage_start' ||
      entry.reason === 'answer' ||
      entry.reason === 'wake_up' ||
      entry.reason === 'request_info') &&
    typeof entry.requestedAt === 'string' &&
    (entry.state === 'queued' ||
      entry.state === 'sent' ||
      entry.state === 'failed') &&
    typeof entry.updatedAt === 'string'
  );
};

const isCandidateScreeningAnswer = (
  value: unknown,
): value is CandidateScreeningAnswer => {
  if (!value || typeof value !== 'object') {
    return false;
  }

  const entry = value as Record<string, unknown>;

  return (
    typeof entry.questionId === 'string' &&
    typeof entry.answer === 'string' &&
    typeof entry.recordedAt === 'string'
  );
};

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

// The bot is chatting with them and the outreach sequencer was not started
export const isBotChatOnly = (
  candidate: CandidateWithFlags | null | undefined,
): boolean =>
  isCandidateFlagTrue(candidate, 'startChat') &&
  !isCandidateFlagTrue(candidate, 'startOutreach');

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
  candidateFlags: mergeCandidateFlags(
    parseCandidateFlags(existingFlags),
    patch,
  ),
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
  const beforeFlags = resolveCandidateFlags({
    candidateFlags: parseCandidateFlags(before),
  });
  const afterFlags = resolveCandidateFlags({
    candidateFlags: parseCandidateFlags(after),
  });

  if (
    typeof afterFlags.stageStartedAt === 'string' &&
    afterFlags.stageStartedAt !== beforeFlags.stageStartedAt
  ) {
    return [];
  }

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
