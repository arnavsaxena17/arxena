import {
  type CandidateAwaitingHuman,
  type CandidateInterviewSlot,
  type CandidateWakeUp,
  buildScreeningPlanPrompt,
  getCandidateConversationStatusDefinition,
  parseCandidateFlags,
  type ScreeningPlan,
} from 'twenty-shared/arx';

// A stage may only start on a chat that is still open. A stopped chat or a
// closed conversation is refused rather than queued, so a stage start can
// never message someone who opted out.
export const getStageStartRefusal = (candidate: {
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

// The screening section of the candidate chat prompt. The plan decides the
// questions, their order and the scoring; the WhatsApp rules keep each one
// short enough to answer on a phone.
export const buildScreeningPrompt = ({
  plan,
  answeredQuestionIds = [],
}: {
  plan: ScreeningPlan;
  answeredQuestionIds?: string[];
}): string =>
  [
    '## Screening',
    buildScreeningPlanPrompt({ plan, answeredQuestionIds }),
    '',
    'WhatsApp rules for these questions:',
    '- One question per message, in 1–3 short lines. Wait for the answer before the next.',
    '- Conversational and respectful. These are often senior people, so no interrogation.',
    '- Answerable by text in under two minutes. No "walk me through your career".',
    '- Do not ask anything the CV already answers; confirm it in one line if it needs checking.',
    '- Never ask about age, marital status, religion, caste, health or family plans.',
    '- If the answer is vague, ask once for the number, team size or scope. Do not repeat the whole question.',
  ].join('\n');
