import {
  type CandidateLaneTurn,
  normalizeFitmentScore,
  parseCandidateFlags,
} from 'twenty-shared/arx';

import { LANE_TURN_CANCELLED } from 'src/engine/core-modules/recruiter-agent/constants/lane-turn-cancelled.constant';
import { type LaneEvent } from 'src/engine/core-modules/recruiter-agent/types/lane-event.type';

export type CandidateSnapshot = {
  id?: string;
  name?: string | null;
  projectId?: string | null;
  rejectionReason?: string | null;
  candConversationStatus?: string | null;
  candidateFlags?: unknown;
  otherFields?: Record<string, unknown> | null;
  updatedAt?: string | Date | null;
};

const readFitment = (
  otherFields: Record<string, unknown> | null | undefined,
): { outcome: string; score: number } | null => {
  const outcome = otherFields?.fitmentOutcome;
  const score = normalizeFitmentScore(otherFields?.fitmentScore);

  return typeof outcome === 'string' && score !== undefined
    ? { outcome, score }
    : null;
};

// A turn still queued is not news: the chat may yet send it
const findNewlyFailedTurn = (
  beforeTurns: CandidateLaneTurn[],
  afterTurns: CandidateLaneTurn[],
): CandidateLaneTurn | undefined => {
  const alreadyFailed = new Set(
    beforeTurns
      .filter((turn) => turn.state === 'failed')
      .map((turn) => turn.turnId),
  );

  return afterTurns.find(
    (turn) =>
      turn.state === 'failed' &&
      turn.error !== LANE_TURN_CANCELLED &&
      !alreadyFailed.has(turn.turnId),
  );
};

// What changed on a candidate, in one sentence each, for the main agent. Null
// when nothing it does not already know changed.
export const describeCandidateChange = (
  before: CandidateSnapshot | undefined,
  after: CandidateSnapshot | undefined,
): LaneEvent | null => {
  if (!after?.id || !after.projectId) {
    return null;
  }

  const beforeFlags = parseCandidateFlags(before?.candidateFlags) ?? {};
  const afterFlags = parseCandidateFlags(after.candidateFlags) ?? {};
  const facts: string[] = [];
  let isQuiet = true;

  const status = after.candConversationStatus ?? null;
  const previousStatus = before?.candConversationStatus ?? null;
  // The recruiter or the agent asked for this change, it is our own first
  // message going out, or it came with a booking, which is reported with its time
  const isOwnStatusChange =
    (status === 'INTERVIEW' &&
      afterFlags.bookedSlot !== undefined &&
      afterFlags.bookedSlot?.bookedAt !== beforeFlags.bookedSlot?.bookedAt) ||
    status === 'WAITING' ||
    (afterFlags.statusSource === 'recruiter' &&
      afterFlags.statusSetAt !== beforeFlags.statusSetAt);

  const note = afterFlags.statusNote ?? after.rejectionReason;
  const hasNewStatus = status !== previousStatus;
  const hasNewNote =
    !!afterFlags.statusNote && afterFlags.statusNote !== beforeFlags.statusNote;

  if (status && (hasNewStatus || hasNewNote) && !isOwnStatusChange) {
    facts.push(
      `Status is now ${status}${hasNewStatus && previousStatus ? ` (was ${previousStatus})` : ''}${note ? `: ${note}` : ''}.`,
    );
    // A new note alone is only worth a turn when it is a hard fact or the
    // recruiter is waited on
    isQuiet =
      !hasNewStatus &&
      status !== 'NEEDS_RECRUITER' &&
      afterFlags.statusSource !== 'system';
  }

  const question = afterFlags.awaitingHuman;

  if (question && question.askedAt !== beforeFlags.awaitingHuman?.askedAt) {
    facts.push(`Asked "${question.question}" and is waiting for the answer.`);
    isQuiet = false;
  }

  const failedTurn = findNewlyFailedTurn(
    beforeFlags.laneTurns ?? [],
    afterFlags.laneTurns ?? [],
  );

  if (failedTurn) {
    facts.push(
      `The message you asked for did not go out: ${failedTurn.error ?? 'the candidate chat sent nothing'}.`,
    );
    isQuiet = false;
  }

  const previousFitment = readFitment(before?.otherFields);
  const fitment = readFitment(after.otherFields);

  // The first score is the sourcing verdict the row already carried. Every
  // screening answer moves the number a little, so only a changed outcome wakes
  // the agent.
  if (
    previousFitment &&
    fitment &&
    (previousFitment.outcome !== fitment.outcome ||
      previousFitment.score !== fitment.score)
  ) {
    const reason = after.otherFields?.fitmentReason;

    facts.push(
      `Fitment ${previousFitment.score} (${previousFitment.outcome}) → ${fitment.score} (${fitment.outcome})${typeof reason === 'string' && reason ? `: ${reason}` : ''}.`,
    );
    isQuiet = isQuiet && previousFitment.outcome === fitment.outcome;
  }

  if (facts.length === 0) {
    return null;
  }

  const text = `${after.name?.trim() || 'A candidate'} (candidateId: ${after.id}): ${facts.join(' ')}`;
  const writtenAt = after.updatedAt
    ? new Date(after.updatedAt).toISOString()
    : text;

  return { id: `${after.id}:${writtenAt}`, text, isQuiet };
};
