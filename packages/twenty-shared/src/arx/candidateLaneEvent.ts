// What the candidate lane tells the central agent, as data rather than prose.
//
// The lane used to report by writing a sentence into the project thread, which
// meant the agent had to parse English to know which candidate moved and why.
// An event carries the facts: the candidate, what changed, and the values on
// both sides. The thread line is rendered from the event, so the two can never
// disagree.
//
// Events are additive: a new kind is a new member of the union, and a reader
// that does not know it ignores it rather than failing.

import { type CandidateConversationStatus } from './candidateConversationStatus';
import { type CandidateInterviewSlot } from './candidateFlags';

// How much the agent should do about an event. `note` is written into the
// thread and read on the next turn; `turn` wakes the agent now.
export type CandidateLaneEventAttention = 'note' | 'turn';

export type CandidateLaneEventKind =
  // The conversation status moved (the classifier, the lane, or the recruiter)
  | 'status'
  // A slot was booked, or the candidate asked for another time
  | 'interview_booked'
  | 'interview_reschedule_requested'
  // The candidate asked something only the recruiter or client can answer
  | 'question_asked'
  // The recruiter's answer was relayed back to the candidate
  | 'question_answered'
  // The video interview was submitted
  | 'video_completed'
  // The fitment score moved, at whatever stage produced it
  | 'fitment'
  // A stage was queued for the candidate
  | 'stage_started'
  // A stage could not be queued, with the reason
  | 'stage_failed'
  // A stage's completion flag flipped: the candidate finished it
  | 'stage_completed'
  // The interview actually happened (the scheduling stage completed)
  | 'interview_held'
  // A deferred action was scheduled for the candidate
  | 'action_scheduled'
  // A deferred action fired
  | 'action_fired'
  // The lane ran a turn but no message reached the candidate, with the reason
  | 'turn_failed'
  // The candidate asked us to stop, or the number is wrong
  | 'opted_out';

export type CandidateLaneEvent = {
  v: 1;
  // Stable per event, so a retried write or a replayed listener is a no-op
  eventId: string;
  candidateId: string;
  projectId: string;
  kind: CandidateLaneEventKind;
  attention: CandidateLaneEventAttention;
  // ISO time the fact happened, not the time it was reported
  at: string;
  // The candidate's name, so a reader does not need a second lookup
  candidateName?: string | null;
  // status
  status?: CandidateConversationStatus;
  previousStatus?: CandidateConversationStatus | null;
  // interview_booked / interview_reschedule_requested
  slot?: CandidateInterviewSlot;
  // question_asked / question_answered
  question?: string;
  answer?: string;
  // fitment
  fitment?: {
    outcome: 'pass' | 'fail' | 'unknown';
    // 0–100
    score: number;
    previousOutcome?: 'pass' | 'fail' | 'unknown';
    previousScore?: number;
    stage?: string;
    reason?: string;
  };
  // stage_started / stage_failed / turn_failed
  stage?: string;
  // status (why it closed) / stage_failed / turn_failed / action_scheduled /
  // action_fired
  reason?: string;
};

// The one-line thread message an event renders to. Kept next to the type so a
// new kind cannot be added without deciding how it reads.
export const renderCandidateLaneEvent = (event: CandidateLaneEvent): string => {
  const who = `${event.candidateName?.trim() || 'A candidate'} (candidateId: ${event.candidateId})`;

  switch (event.kind) {
    case 'status':
      return `${who} is now "${event.status ?? 'unknown'}"${
        event.previousStatus ? ` (was ${event.previousStatus})` : ''
      }${event.reason ? `: ${event.reason}` : ''}.`;
    case 'interview_booked':
      return `${who} booked an interview${event.slot ? ` at ${event.slot.start} (${event.slot.timeZone})` : ''}.`;
    case 'interview_reschedule_requested':
      return `${who} asked to move the interview${event.slot ? ` from ${event.slot.start}` : ''}.`;
    case 'question_asked':
      return `${who} asked "${event.question ?? 'a question'}" and is waiting on the recruiter.`;
    case 'question_answered':
      return `${who} was given the recruiter's answer${event.question ? ` to "${event.question}"` : ''}.`;
    case 'video_completed':
      return `${who} submitted the video interview.`;
    case 'fitment': {
      const fitment = event.fitment;

      if (!fitment) {
        return `${who} fitment changed.`;
      }

      const move =
        fitment.previousScore === undefined
          ? `${fitment.score} (${fitment.outcome})`
          : `${fitment.previousScore} → ${fitment.score} (${fitment.previousOutcome ?? '?'} → ${fitment.outcome})`;

      return `${who} fitment ${move}${fitment.stage ? ` at the ${fitment.stage} stage` : ''}${fitment.reason ? `: ${fitment.reason}` : ''}.`;
    }
    case 'stage_started':
      return `${who} started the ${event.stage ?? 'next'} stage.`;
    case 'stage_failed':
      return `${who} could not start the ${event.stage ?? 'next'} stage${event.reason ? `: ${event.reason}` : ''}.`;
    case 'stage_completed':
      return `${who} finished the ${event.stage ?? 'current'} stage.`;
    case 'interview_held':
      return `${who} had the interview${event.slot ? ` at ${event.slot.start}` : ''}.`;
    case 'action_scheduled':
      return `${who} has a follow-up scheduled${event.at ? ` for ${event.at}` : ''}${event.reason ? `: ${event.reason}` : ''}.`;
    case 'action_fired':
      return `${who} follow-up ran${event.reason ? `: ${event.reason}` : ''}.`;
    case 'turn_failed':
      return `${who} did not get a message${event.stage ? ` on the ${event.stage} stage` : ''}${event.reason ? `: ${event.reason}` : ''}.`;
    case 'opted_out':
      return `${who} asked us to stop, or the number is wrong. The chat is stopped.`;
  }
};

// A stable id for an event, so the same fact reported twice is one event. The
// parts that identify the fact are the candidate, the kind, and the value it
// moved to; the time is deliberately not part of it.
export const buildCandidateLaneEventId = ({
  candidateId,
  kind,
  discriminator,
}: {
  candidateId: string;
  kind: CandidateLaneEventKind;
  discriminator: string;
}): string => `${candidateId}:${kind}:${discriminator}`;
