import {
  type CandidateAwaitingHuman,
  type CandidateBookedSlot,
  type CandidateInterviewRound,
  type CandidateWakeUp,
  parseCandidateFlags,
} from 'twenty-shared/arx';

// What the candidate chat is told about the candidate and the role, beyond the
// transcript. The recruiter's saved instructions used to reach only the main
// agent's thread brief, so a "salary max 18L, no relocation" line on the
// project was invisible to the agent negotiating with the candidate.
export type LaneBriefInput = {
  project?: {
    name?: string | null;
    jobLocation?: string | null;
    companyDetails?: string | null;
    specificCriteria?: string | null;
    talentConsiderations?: string | null;
  } | null;
  candidate?: {
    name?: string | null;
    candConversationStatus?: string | null;
    candidateFlags?: unknown;
  } | null;
  // The stage the turn runs, so the brief can say what this turn is for
  stage?: string | null;
  // The instruction the turn was queued with, when it was not a plain reply
  directive?: string | null;
  // The screening plan's progress, when the project has one
  screening?: {
    answered: number;
    total: number;
    outcome?: string | null;
  } | null;
  // The last few transcript lines, oldest first
  transcript?: string[];
};

const STAGE_OBJECTIVES: Record<string, string> = {
  startChat:
    'Assess interest and fitment: share the JD, ask the screening questions, and record each answer.',
  startMeetingSchedulingChat:
    'Book the interview at one of the offered slots. Do not offer a time that is not on the list.',
};

const formatSlot = (slot: { start: string; end: string; timeZone: string }) =>
  `${slot.start} → ${slot.end} (${slot.timeZone})`;

const section = (title: string, lines: string[]): string | null => {
  const body = lines.filter((line) => line.trim().length > 0);

  return body.length > 0 ? [`## ${title}`, ...body].join('\n') : null;
};

// The `## Current context` block appended to every stage prompt. It is built
// from the candidate's own flags and the project's saved fields, so the chat
// never has to guess what the recruiter already decided.
export const buildLaneBrief = (input: LaneBriefInput): string => {
  const flags = parseCandidateFlags(input.candidate?.candidateFlags) ?? {};
  const project = input.project ?? null;
  const sections: Array<string | null> = [];

  const objective = input.stage ? STAGE_OBJECTIVES[input.stage] : null;

  sections.push(
    section('This turn', [
      objective ? `- Stage: ${input.stage}. ${objective}` : '',
      input.directive
        ? `- The recruiter asked you to do this now: ${input.directive}`
        : '',
    ]),
  );

  sections.push(
    section('The role', [
      project?.name ? `- Role: ${project.name}` : '',
      project?.jobLocation ? `- Location: ${project.jobLocation}` : '',
      project?.companyDetails ? `- Client: ${project.companyDetails}` : '',
    ]),
  );

  // The recruiter's own words, verbatim: paraphrasing them would let the chat
  // soften a hard limit
  sections.push(
    section('Recruiter instructions (these override anything you infer)', [
      project?.specificCriteria?.trim()
        ? `- ${project.specificCriteria.trim().split('\n').join('\n- ')}`
        : '',
      project?.talentConsiderations?.trim()
        ? `- What the recruiter weighs: ${project.talentConsiderations.trim()}`
        : '',
    ]),
  );

  const round: CandidateInterviewRound | null = flags.interviewRound ?? null;
  const booked: CandidateBookedSlot | null = flags.bookedSlot ?? null;

  sections.push(
    section('Interview', [
      booked
        ? `- Booked: ${formatSlot(booked)}. Do not offer another time unless the candidate asks to move it.`
        : '',
      !booked && round && round.slots.length > 0
        ? `- Offered slots (the only times you may confirm):\n${round.slots
            .map((slot) => `  - ${formatSlot(slot)}`)
            .join('\n')}`
        : '',
      !booked && (!round || round.slots.length === 0)
        ? '- No slots have been offered yet. Do not confirm a time; tell the candidate the recruiter will share times.'
        : '',
    ]),
  );

  const awaitingHuman: CandidateAwaitingHuman | null =
    flags.awaitingHuman ?? null;

  sections.push(
    section('Open question', [
      awaitingHuman
        ? `- The candidate asked "${awaitingHuman.question}" and is waiting on the recruiter. Do not answer it yourself.`
        : '',
    ]),
  );

  sections.push(
    section('Screening', [
      input.screening
        ? `- ${input.screening.answered} of ${input.screening.total} questions answered${input.screening.outcome ? `; outcome: ${input.screening.outcome}` : ''}.`
        : '',
    ]),
  );

  const wakeUps: CandidateWakeUp[] = flags.wakeUps ?? [];

  sections.push(
    section('Pending follow-ups', [
      ...wakeUps.map(
        (wakeUp) =>
          `- ${wakeUp.kind} at ${wakeUp.at}${wakeUp.note ? ` (${wakeUp.note})` : ''}`,
      ),
    ]),
  );

  sections.push(
    section('Conversation so far', [
      input.candidate?.candConversationStatus
        ? `- Status: ${input.candidate.candConversationStatus}`
        : '',
      ...(input.transcript ?? []).map((line) => `- ${line}`),
    ]),
  );

  const body = sections.filter((entry): entry is string => !!entry);

  return body.length > 0 ? `## Current context\n${body.join('\n\n')}` : '';
};
