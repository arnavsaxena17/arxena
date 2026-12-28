import {
  type CandidateInterviewSlot,
  type CandidateWakeUp,
  buildScreeningPlanPrompt,
  getCandidateConversationStatusDefinition,
  parseCandidateFlags,
  type ScreeningPlan,
} from 'twenty-shared/arx';

// Also read by the candidate chat worker, which sends this one at any hour
export const INTERVIEW_REMINDER_1H_PROMPT =
  "[Arxena] The candidate's interview is in about an hour.";

// A chat may only be given a goal while it is still open. A stopped chat or a
// closed conversation is refused rather than queued, so a start can never
// message someone who opted out.
export const getChatStartRefusal = (candidate: {
  candConversationStatus?: string | null;
  candidateFlags?: unknown;
}): 'stopped' | 'closed' | null => {
  const flags = parseCandidateFlags(candidate.candidateFlags) ?? {};

  if (flags.stopChat === true) {
    return 'stopped';
  }

  const definition = getCandidateConversationStatusDefinition(
    candidate.candConversationStatus,
  );

  return definition?.isTerminal === true ? 'closed' : null;
};

// Slots match on their start instant, whatever zone or format they came in
const sameInstant = (left: string, right: string): boolean => {
  const leftTime = new Date(left).getTime();
  const rightTime = new Date(right).getTime();

  return (
    !Number.isNaN(leftTime) &&
    !Number.isNaN(rightTime) &&
    leftTime === rightTime
  );
};

export const isSlotOffered = (
  offeredSlots: CandidateInterviewSlot[],
  start: string,
): CandidateInterviewSlot | null =>
  offeredSlots.find((slot) => sameInstant(slot.start, start)) ?? null;

export const findBookedSlotConflict = (
  bookedSlots: CandidateInterviewSlot[],
  start: string,
): CandidateInterviewSlot | null =>
  bookedSlots.find((slot) => sameInstant(slot.start, start)) ?? null;

// A scheduling round is only worth writing if every slot is a real, future,
// non-overlapping interval. Returns the reason it is not, or null when it is.
export const validateInterviewSlots = (
  slots: CandidateInterviewSlot[],
  now: Date = new Date(),
): string | null => {
  if (slots.length === 0) {
    return 'Give at least one interview slot.';
  }

  const intervals: Array<{ start: number; end: number }> = [];

  for (const slot of slots) {
    const start = new Date(slot.start).getTime();
    const end = new Date(slot.end).getTime();

    if (Number.isNaN(start) || Number.isNaN(end)) {
      return `Slot "${slot.start}" is not a valid ISO date.`;
    }

    if (end <= start) {
      return `Slot "${slot.start}" ends before it starts.`;
    }

    if (start <= now.getTime()) {
      return `Slot "${slot.start}" is in the past.`;
    }

    if (!slot.timeZone?.trim()) {
      return `Slot "${slot.start}" has no time zone.`;
    }

    intervals.push({ start, end });
  }

  const sorted = [...intervals].sort((left, right) => left.start - right.start);

  for (let index = 1; index < sorted.length; index++) {
    if (sorted[index].start < sorted[index - 1].end) {
      return 'Two of the offered slots overlap.';
    }
  }

  return null;
};

const describeInterview = (note: string | null | undefined): string =>
  note ? ` ${note}.` : '';

// The instruction a follow-up hands the candidate chat when it is due
export const buildWakeUpPrompt = (wakeUp: CandidateWakeUp): string => {
  const today = wakeUp.at.slice(0, 10);

  switch (wakeUp.kind) {
    case 'interview_reminder_night_before':
      return `[Arxena] ${today}: The candidate's interview is tomorrow.${describeInterview(wakeUp.note)} Remind them in one or two lines.`;
    case 'interview_reminder_1h':
      return `${INTERVIEW_REMINDER_1H_PROMPT}${describeInterview(wakeUp.note)} Remind them in one line.`;
    case 'chat_follow_up':
      return `[Arxena] ${today}: This is the follow-up you scheduled${wakeUp.note ? `: ${wakeUp.note}` : '.'} Read what has been said since. If the candidate already replied or it no longer makes sense, reply with "#DONTRESPOND#".`;
    case 'scheduled_action':
      return `[Arxena] ${today}: ${wakeUp.note ?? 'Carry out the follow-up you scheduled for this candidate.'}`;
  }
};

// What the candidate chat still has to find out
export const buildScreeningPrompt = ({
  plan,
  answeredQuestionIds = [],
}: {
  plan: ScreeningPlan;
  answeredQuestionIds?: string[];
}): string =>
  [
    buildScreeningPlanPrompt({ plan, answeredQuestionIds }),
    'Never ask about age, marital status, religion, caste, health or family plans.',
  ].join('\n');
