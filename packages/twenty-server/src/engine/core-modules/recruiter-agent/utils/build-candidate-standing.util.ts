import {
  getCandidateConversationStatusDefinition,
  parseCandidateFlags,
} from 'twenty-shared/arx';

import { type ProjectStatus } from 'src/engine/core-modules/recruiter-agent/utils/job-status.util';

export type CandidateStanding = {
  stage:
    | 'in_conversation'
    | 'with_recruiter'
    | 'shared_with_client'
    | 'interview_booked'
    | 'interview_done'
    | 'offer'
    | 'joining'
    | 'joined'
    | 'awaiting_update';
  summary: string;
  interview: { start: string; end: string; timeZone: string } | null;
  joiningDate: string | null;
  nextStep: string;
  // The recruiter owes this candidate an update and must be told they asked
  needsRecruiterUpdate: boolean;
};

export type CandidateStandingInput = {
  candConversationStatus: string | null;
  candidateFlags: unknown;
  clientDecision: string | null;
  isShared: boolean;
  offer: unknown;
  joining: unknown;
  projectStatus: ProjectStatus;
};

const SCREENING_COMPLETE_RANK =
  getCandidateConversationStatusDefinition('SCREENING_COMPLETE')?.rank ?? 60;

const asRecord = (value: unknown): Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};

const asText = (value: unknown): string | null =>
  typeof value === 'string' && value.trim().length > 0 ? value.trim() : null;

// Turns the row into what the candidate may hear. The client's decision and
// the reason for a closed chat never leave this function: a rejected candidate
// only learns that the recruiter will update them.
export const buildCandidateStanding = (
  input: CandidateStandingInput,
  now: Date = new Date(),
): CandidateStanding => {
  const flags = parseCandidateFlags(input.candidateFlags) ?? {};
  const definition = getCandidateConversationStatusDefinition(
    input.candConversationStatus,
  );
  const offer = asRecord(input.offer);
  const joining = asRecord(input.joining);
  const joiningDate =
    asText(joining.joiningDate) ?? asText(offer.joiningDate) ?? null;
  const base = {
    interview: null,
    joiningDate: null,
    needsRecruiterUpdate: false,
  };

  if (joining.joined === true || joining.status === 'joined') {
    return {
      ...base,
      stage: 'joined',
      summary: 'Your joining is recorded.',
      joiningDate,
      nextStep: 'Nothing is needed from you.',
    };
  }

  const isClosed =
    input.clientDecision === 'REJECTED' ||
    definition?.isTerminal === true ||
    flags.stopChat === true ||
    input.projectStatus === 'CLOSED' ||
    input.projectStatus === 'FILLED';
  const isOfferAccepted = !!(
    asText(offer.acceptedAt) || asText(offer.signedReceivedAt)
  );

  // A filled job is usually filled by the person who accepted
  if (isOfferAccepted && input.clientDecision !== 'REJECTED') {
    return {
      ...base,
      stage: 'joining',
      summary: 'Your offer is accepted.',
      joiningDate,
      nextStep: joiningDate
        ? `Get ready to join on ${joiningDate}.`
        : 'The recruiter will confirm your joining date.',
    };
  }

  if (isClosed) {
    return {
      ...base,
      stage: 'awaiting_update',
      summary: 'The recruiter will update you.',
      nextStep: 'Nothing is needed from you now.',
      needsRecruiterUpdate: true,
    };
  }

  // The offer column also holds budget and draft terms, so an offer only
  // counts once a letter exists
  if (offer.offerLetter) {
    return {
      ...base,
      stage: 'offer',
      summary: 'You are at the offer stage.',
      nextStep: 'Review the offer and reply with your decision or questions.',
    };
  }

  const slot = flags.bookedSlot;

  if (slot) {
    const isPast = new Date(slot.end).getTime() < now.getTime();

    return {
      ...base,
      stage: isPast ? 'interview_done' : 'interview_booked',
      summary: isPast
        ? 'Your interview time has passed and the outcome is awaited.'
        : 'Your interview is booked.',
      interview: { start: slot.start, end: slot.end, timeZone: slot.timeZone },
      nextStep: isPast
        ? 'The recruiter will share the outcome.'
        : 'Attend the interview at the booked time.',
    };
  }

  if (input.isShared) {
    return {
      ...base,
      stage: 'shared_with_client',
      summary: 'Your profile has been shared with the client.',
      nextStep: 'The recruiter will tell you when there is news.',
    };
  }

  if ((definition?.rank ?? 0) >= SCREENING_COMPLETE_RANK) {
    return {
      ...base,
      stage: 'with_recruiter',
      summary: 'The recruiter is reviewing your profile.',
      nextStep: 'The recruiter will tell you the next step.',
    };
  }

  return {
    ...base,
    stage: 'in_conversation',
    summary: 'We are still collecting your details for this role.',
    nextStep: 'Answer the open questions in this chat.',
  };
};
