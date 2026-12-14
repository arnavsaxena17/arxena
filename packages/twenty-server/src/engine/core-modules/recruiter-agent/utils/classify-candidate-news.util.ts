import {
  buildCandidateLaneEventId,
  type CandidateConversationStatus,
  type CandidateLaneEvent,
  type CandidateLaneTurn,
  type CandidateWakeUp,
  getCandidateConversationStatusDefinition,
  normalizeFitmentScore,
  parseCandidateFlags,
} from 'twenty-shared/arx';

// The stages a candidate chat can run, in order. Kept here rather than imported
// from the lane service so the classifier stays dependency-free.
const CANDIDATE_CHAT_STAGES = [
  'startChat',
  'startVideoInterviewChat',
  'startMeetingSchedulingChat',
] as const;

export type CandidateNewsSnapshot = {
  id?: string;
  name?: string | null;
  projectId?: string | null;
  status?: string | null;
  candConversationStatus?: string | null;
  candidateFlags?: unknown;
  otherFields?: Record<string, unknown> | null;
};

// The pipeline status is mostly the recruiter's own; only what the candidate
// bot sets is worth a note
const PIPELINE_NOTE_STATUSES: Record<string, string> = {
  INTERESTED: 'marked interested',
  NOT_INTERESTED: 'marked not interested',
  CV_RECEIVED: 'sent their CV',
};

type FitmentSnapshot = {
  outcome: 'pass' | 'fail' | 'unknown';
  score: number;
  stage?: string;
  reason?: string;
};

const readFitment = (
  otherFields: Record<string, unknown> | null | undefined,
): FitmentSnapshot | null => {
  const outcome = otherFields?.fitmentOutcome;
  const score = normalizeFitmentScore(otherFields?.fitmentScore);

  if (
    (outcome !== 'pass' && outcome !== 'fail' && outcome !== 'unknown') ||
    score === undefined
  ) {
    return null;
  }

  const stage =
    typeof otherFields?.fitmentStage === 'string'
      ? otherFields.fitmentStage
      : undefined;
  const reason =
    typeof otherFields?.fitmentReason === 'string'
      ? otherFields.fitmentReason
      : undefined;

  return { outcome, score, ...(stage && { stage }), ...(reason && { reason }) };
};

// A turn that moved to failed between the two snapshots. A turn that was
// already failed before is not news, and a turn that is still queued is not
// news either: the lane may still be working on it.
const findNewlyFailedLaneTurn = (
  beforeFlags: unknown,
  afterFlags: unknown,
): CandidateLaneTurn | null => {
  const beforeTurns = parseCandidateFlags(beforeFlags)?.laneTurns ?? [];
  const afterTurns = parseCandidateFlags(afterFlags)?.laneTurns ?? [];
  const beforeStates = new Map(
    beforeTurns.map((turn) => [turn.turnId, turn.state]),
  );

  return (
    afterTurns.find(
      (turn) =>
        turn.state === 'failed' && beforeStates.get(turn.turnId) !== 'failed',
    ) ?? null
  );
};

// A stage's completion flag flipping is the only signal that the candidate
// finished it. candidateFlags was not watched before, so the master agent never
// heard that an interview had actually been held.
const findCompletedStage = (
  beforeFlags: unknown,
  afterFlags: unknown,
): string | null => {
  const before = parseCandidateFlags(beforeFlags) ?? {};
  const after = parseCandidateFlags(afterFlags) ?? {};

  for (const stage of CANDIDATE_CHAT_STAGES) {
    const key = `${stage}Completed` as keyof typeof after;

    if (after[key] === true && before[key] !== true) {
      return stage;
    }
  }

  return null;
};

// A wake-up that was pending before and is gone now, with no reply in between,
// is an action that fired. The lane removes the entry when the job runs.
const findFiredAction = (
  beforeFlags: unknown,
  afterFlags: unknown,
): CandidateWakeUp | null => {
  const before = parseCandidateFlags(beforeFlags)?.wakeUps ?? [];
  const after = parseCandidateFlags(afterFlags)?.wakeUps ?? [];
  const afterKeys = new Set(after.map((entry) => `${entry.kind}:${entry.at}`));

  return (
    before.find(
      (entry) =>
        entry.kind === 'scheduled_action' &&
        !afterKeys.has(`${entry.kind}:${entry.at}`),
    ) ?? null
  );
};

const findScheduledAction = (
  beforeFlags: unknown,
  afterFlags: unknown,
): CandidateWakeUp | null => {
  const before = parseCandidateFlags(beforeFlags)?.wakeUps ?? [];
  const after = parseCandidateFlags(afterFlags)?.wakeUps ?? [];
  const beforeKeys = new Set(
    before.map((entry) => `${entry.kind}:${entry.at}`),
  );

  return (
    after.find(
      (entry) =>
        entry.kind === 'scheduled_action' &&
        !beforeKeys.has(`${entry.kind}:${entry.at}`),
    ) ?? null
  );
};

// D4: what the agent hears is decided by each conversation status's
// attention level in twenty-shared/arx/candidateConversationStatus.ts.
//
// The result is typed events, not sentences: the thread line is rendered from
// the event, so a reader never has to parse English to know which candidate
// moved and why.
export const classifyCandidateNews = (
  before: CandidateNewsSnapshot | undefined,
  after: CandidateNewsSnapshot | undefined,
): CandidateLaneEvent[] => {
  if (!after?.id || !after.projectId) {
    return [];
  }

  const events: CandidateLaneEvent[] = [];
  const at = new Date().toISOString();
  const base = {
    v: 1 as const,
    candidateId: after.id,
    projectId: after.projectId,
    candidateName: after.name ?? null,
    at,
  };

  const conversationStatus = after.candConversationStatus ?? null;
  const previousStatus = before?.candConversationStatus ?? null;
  const definition =
    getCandidateConversationStatusDefinition(conversationStatus);

  if (
    definition &&
    conversationStatus !== previousStatus &&
    definition.attention !== 'none'
  ) {
    const flags = parseCandidateFlags(after.candidateFlags);
    const status = definition.value as CandidateConversationStatus;
    const previous = previousStatus as CandidateConversationStatus | null;

    // A status that carries a fact gets the fact's own kind, so the agent can
    // act on the fact without reading the status name
    if (
      status === 'CANDIDATE_HAS_QUESTION_FOR_RECRUITER' &&
      flags?.awaitingHuman
    ) {
      events.push({
        ...base,
        eventId: buildCandidateLaneEventId({
          candidateId: after.id,
          kind: 'question_asked',
          discriminator: flags.awaitingHuman.askedAt,
        }),
        kind: 'question_asked',
        attention: 'turn',
        status,
        previousStatus: previous,
        question: flags.awaitingHuman.question,
      });
    } else if (status === 'INTERVIEW_SCHEDULED' && flags?.bookedSlot) {
      events.push({
        ...base,
        eventId: buildCandidateLaneEventId({
          candidateId: after.id,
          kind: 'interview_booked',
          discriminator: flags.bookedSlot.start,
        }),
        kind: 'interview_booked',
        attention: 'turn',
        status,
        previousStatus: previous,
        slot: {
          start: flags.bookedSlot.start,
          end: flags.bookedSlot.end,
          timeZone: flags.bookedSlot.timeZone,
        },
      });
    } else if (status === 'INTERVIEW_RESCHEDULE_REQUESTED') {
      events.push({
        ...base,
        eventId: buildCandidateLaneEventId({
          candidateId: after.id,
          kind: 'interview_reschedule_requested',
          discriminator: flags?.bookedSlot?.start ?? at,
        }),
        kind: 'interview_reschedule_requested',
        attention: 'turn',
        status,
        previousStatus: previous,
        ...(flags?.bookedSlot && {
          slot: {
            start: flags.bookedSlot.start,
            end: flags.bookedSlot.end,
            timeZone: flags.bookedSlot.timeZone,
          },
        }),
      });
    } else if (status === 'CANDIDATE_OPTED_OUT' || status === 'WRONG_CONTACT') {
      events.push({
        ...base,
        eventId: buildCandidateLaneEventId({
          candidateId: after.id,
          kind: 'opted_out',
          discriminator: status,
        }),
        kind: 'opted_out',
        attention: 'note',
        status,
        previousStatus: previous,
      });
    } else {
      events.push({
        ...base,
        eventId: buildCandidateLaneEventId({
          candidateId: after.id,
          kind: 'status',
          discriminator: status,
        }),
        kind: 'status',
        attention: definition.attention,
        status,
        previousStatus: previous,
      });
    }
  }

  const pipelineStatus = after.status ?? null;

  if (
    pipelineStatus &&
    pipelineStatus !== (before?.status ?? null) &&
    PIPELINE_NOTE_STATUSES[pipelineStatus]
  ) {
    events.push({
      ...base,
      eventId: buildCandidateLaneEventId({
        candidateId: after.id,
        kind: 'status',
        discriminator: `pipeline:${pipelineStatus}`,
      }),
      kind: 'status',
      attention: 'note',
    });
  }

  const previousFitment = readFitment(before?.otherFields);
  const nextFitment = readFitment(after.otherFields);
  // No previous score: the first score is not a change, it is the sourcing
  // verdict the row already carried
  if (
    previousFitment &&
    nextFitment &&
    (previousFitment.outcome !== nextFitment.outcome ||
      previousFitment.score !== nextFitment.score)
  ) {
    events.push({
      ...base,
      eventId: buildCandidateLaneEventId({
        candidateId: after.id,
        kind: 'fitment',
        discriminator: `${nextFitment.outcome}:${nextFitment.score}`,
      }),
      kind: 'fitment',
      // A move inside the same outcome is a note; an outcome flip is a turn
      attention:
        previousFitment.outcome === nextFitment.outcome ? 'note' : 'turn',
      fitment: {
        outcome: nextFitment.outcome,
        score: nextFitment.score,
        previousOutcome: previousFitment.outcome,
        previousScore: previousFitment.score,
        ...(nextFitment.stage && { stage: nextFitment.stage }),
        ...(nextFitment.reason && { reason: nextFitment.reason }),
      },
    });
  }

  // A lane turn that ended without a message is a fact the recruiter has to
  // hear: the agent asked for it, so it must not assume it went out. Only a
  // turn that moved to failed is reported, and only once per turn.
  const failedTurn = findNewlyFailedLaneTurn(
    before?.candidateFlags,
    after.candidateFlags,
  );

  if (failedTurn) {
    events.push({
      ...base,
      eventId: buildCandidateLaneEventId({
        candidateId: after.id,
        kind: 'turn_failed',
        discriminator: failedTurn.turnId,
      }),
      kind: 'turn_failed',
      attention: 'turn',
      stage: failedTurn.stage,
      reason: failedTurn.error ?? 'The candidate chat did not send a message.',
    });
  }

  // A stage finishing is a fact the recruiter can see in the project brief, so
  // it is a note: waking the agent for every screening completion is what made
  // a batch of them sixty turns. The status move that follows it is what
  // interrupts, when it needs the recruiter.
  const completedStage = findCompletedStage(
    before?.candidateFlags,
    after.candidateFlags,
  );

  if (completedStage) {
    const flags = parseCandidateFlags(after.candidateFlags);
    const isInterviewHeld = completedStage === 'startMeetingSchedulingChat';

    events.push({
      ...base,
      eventId: buildCandidateLaneEventId({
        candidateId: after.id,
        kind: isInterviewHeld ? 'interview_held' : 'stage_completed',
        discriminator: completedStage,
      }),
      kind: isInterviewHeld ? 'interview_held' : 'stage_completed',
      attention: 'note',
      stage: completedStage,
      ...(isInterviewHeld && flags?.bookedSlot
        ? {
            slot: {
              start: flags.bookedSlot.start,
              end: flags.bookedSlot.end,
              timeZone: flags.bookedSlot.timeZone,
            },
          }
        : {}),
    });
  }

  // Deferred intent: the agent should know a follow-up is pending, and when it
  // ran, without polling the lane.
  const scheduledAction = findScheduledAction(
    before?.candidateFlags,
    after.candidateFlags,
  );

  if (scheduledAction) {
    events.push({
      ...base,
      eventId: buildCandidateLaneEventId({
        candidateId: after.id,
        kind: 'action_scheduled',
        discriminator: scheduledAction.at,
      }),
      kind: 'action_scheduled',
      attention: 'note',
      at: scheduledAction.at,
      reason: scheduledAction.note ?? undefined,
    });
  }

  const firedAction = findFiredAction(
    before?.candidateFlags,
    after.candidateFlags,
  );

  if (firedAction) {
    events.push({
      ...base,
      eventId: buildCandidateLaneEventId({
        candidateId: after.id,
        kind: 'action_fired',
        discriminator: firedAction.at,
      }),
      kind: 'action_fired',
      attention: 'note',
      at: firedAction.at,
      reason: firedAction.note ?? undefined,
    });
  }

  return events;
};
