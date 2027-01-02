import {
  type CandidateAwaitingHuman,
  type CandidateBookedSlot,
  type CandidateInterviewRound,
  type CandidateWakeUp,
  getCandidateWakeUpId,
  parseCandidateFlags,
} from 'twenty-shared/arx';

import {
  MessagingChannel,
  messagingChannelEquals,
} from 'src/engine/core-modules/arx-chat/utils/messaging-channel.util';
import { formatInterviewSlot } from 'src/engine/core-modules/recruiter-agent/utils/format-interview-slot.util';

// What the candidate chat is told about the candidate and the role, beyond the
// transcript. Only guidance the recruiter approved for candidates goes in: the
// project's internal criteria (salary caps, what is weighed) stay out, because
// a prompt that must not be repeated can still be repeated.
export type LaneBriefInput = {
  project?: {
    name?: string | null;
    jobLocation?: string | null;
    companyDetails?: string | null;
  } | null;
  candidateGuidance?: string | null;
  candidate?: {
    name?: string | null;
    candConversationStatus?: string | null;
    candidateFlags?: unknown;
    messagingChannel?: string | null;
    people?: {
      phones?: { primaryPhoneNumber?: string | null } | null;
    } | null;
  } | null;
  // Names of the files on the candidate's record, newest first
  fileNames?: string[];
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

const section = (title: string, lines: string[]): string | null => {
  const body = lines.filter((line) => line.trim().length > 0);

  return body.length > 0 ? [`## ${title}`, ...body].join('\n') : null;
};

// The `## Current context` block appended to the prompt. It is built
// from the candidate's own flags and the project's saved fields, so the chat
// never has to guess what the recruiter already decided.
export const buildLaneBrief = (input: LaneBriefInput): string => {
  const flags = parseCandidateFlags(input.candidate?.candidateFlags) ?? {};
  const project = input.project ?? null;
  const sections: Array<string | null> = [];

  sections.push(
    section('This turn', [
      // Without it the model guesses the year, and a reminder is refused as past
      `- Now: ${new Date().toLocaleString('en-IN', { dateStyle: 'full', timeStyle: 'short', timeZone: 'Asia/Kolkata' })} (+05:30)`,
      `- Channel: ${messagingChannelEquals(input.candidate?.messagingChannel, MessagingChannel.LINKEDIN_CONNECT) ? 'LinkedIn' : 'WhatsApp'}`,
      flags.goal ? `- Goal: ${flags.goal}` : '',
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
      input.candidateGuidance?.trim()
        ? `- ${input.candidateGuidance.trim().split('\n').join('\n- ')}`
        : '',
    ]),
  );

  sections.push(
    section('On record', [
      `- Files: ${input.fileNames?.length ? input.fileNames.join(', ') : 'none, so no CV yet'}`,
      `- Phone number: ${input.candidate?.people?.phones?.primaryPhoneNumber?.trim() ? 'yes' : 'none'}`,
    ]),
  );

  const round: CandidateInterviewRound | null = flags.interviewRound ?? null;
  const booked: CandidateBookedSlot | null = flags.bookedSlot ?? null;

  sections.push(
    section('Interview', [
      booked
        ? `- Booked: ${formatInterviewSlot(booked)}. Do not offer another time unless the candidate asks to move it.`
        : '',
      !booked && round && round.slots.length > 0
        ? `- Offered slots (the only times you may confirm):\n${round.slots
            .map((slot) => `  - ${formatInterviewSlot(slot)}`)
            .join('\n')}`
        : '',
      !booked && (!round || round.slots.length === 0)
        ? '- No slots have been offered yet. Do not confirm an interview time; if they ask for one, say you will come back to them.'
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
          `- ${wakeUp.at}: ${wakeUp.note ?? wakeUp.kind} (reminderId: ${getCandidateWakeUpId(wakeUp)})`,
      ),
    ]),
  );

  sections.push(
    section('Conversation so far', [
      input.candidate?.candConversationStatus
        ? `- Status: ${input.candidate.candConversationStatus}${flags.statusNote ? `, ${flags.statusNote}` : ''}${flags.statusSource ? ` (set by ${flags.statusSource === 'candidate_chat' ? 'you' : `the ${flags.statusSource}`})` : ''}`
        : '',
      ...(input.transcript ?? []).map((line) => `- ${line}`),
    ]),
  );

  const body = sections.filter((entry): entry is string => !!entry);

  return body.length > 0 ? `## Current context\n${body.join('\n\n')}` : '';
};
