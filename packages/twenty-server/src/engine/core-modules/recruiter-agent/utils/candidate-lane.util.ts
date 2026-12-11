import {
  type CandidateAwaitingHuman,
  type CandidateInterviewSlot,
  type CandidateWakeUp,
} from 'twenty-shared/arx';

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

// The interim prompt a wake-up hands the candidate chat model. The built-in
// reminder keywords keep the behaviour the project prompts already describe.
export const buildWakeUpPrompt = (
  wakeUp: CandidateWakeUp,
  awaitingHuman: CandidateAwaitingHuman | null,
): string => {
  switch (wakeUp.kind) {
    case 'interview_reminder_night_before':
      return 'firstInterviewReminder';
    case 'interview_reminder_1h':
      return 'secondInterviewReminder';
    case 'nudge_no_reply':
      return `[Arxena] ${wakeUp.at.slice(0, 10)}: The candidate has not replied to your last message. Send one short, friendly nudge. Do not repeat the whole message.`;
    case 'chase_screening_question':
      return `[Arxena] ${wakeUp.at.slice(0, 10)}: The candidate has not answered the screening question${wakeUp.note ? ` "${wakeUp.note}"` : ''}. Ask it again briefly.`;
    case 'awaiting_human_holding':
      return `[Arxena] ${wakeUp.at.slice(0, 10)}: You told the candidate you would check${awaitingHuman ? ` "${awaitingHuman.question}"` : ''} with the recruiter. There is no answer yet. Tell them it is still being checked and you will come back. Do not guess an answer.`;
  }
};
