import { isNonEmptyString } from '@sniptt/guards';
import { CANDIDATE_CONVERSATION_STATUS_DEFINITIONS } from 'twenty-shared/arx';
import { isDefined } from 'twenty-shared/utils';

import { type OutreachPersonRow } from '@/outreach-home/types/outreach-home.types';
import { CHAT_GROUP_ATTENTION_ORDER } from '@/outreach-home/utils/sortPeopleByAttention';

export const CHAT_STATUS_QUEUE_FILTERS =
  CANDIDATE_CONVERSATION_STATUS_DEFINITIONS.filter(
    ({ value }) => value !== 'NOT_CONTACTED',
  ).map(({ value, label }) => ({
    id: `chat:${value}` as const,
    label: `Chat: ${label}`,
  }));

// On a phone only the first few pills are visible, so who needs the recruiter
// comes first
export const MOBILE_CHAT_STATUS_FILTERS =
  CANDIDATE_CONVERSATION_STATUS_DEFINITIONS.filter(
    ({ value }) => value !== 'NOT_CONTACTED',
  )
    .sort(
      (left, right) =>
        CHAT_GROUP_ATTENTION_ORDER[left.group] -
        CHAT_GROUP_ATTENTION_ORDER[right.group],
    )
    .map(({ value, label }) => ({ id: `chat:${value}` as const, label }));

export const OUTREACH_PEOPLE_QUEUE_FILTERS = [
  { id: 'QUEUED', label: 'To send' },
  { id: 'CONNECTION_SENT', label: 'Connect sent' },
  { id: 'awaiting_reply', label: 'Awaiting reply' },
  { id: 'not_replied', label: 'No reply' },
  { id: 'needs_approval', label: 'Needs approval' },
  { id: 'workflow_failed', label: 'Workflow failed' },
  { id: 'intent', label: 'Intent' },
  { id: 'follow_up_due', label: 'Follow-up due' },
  { id: 'meeting_booked', label: 'Meeting booked' },
  { id: 'not_interested', label: 'Not interested' },
  { id: 'snoozed', label: 'Snoozed' },
  { id: 'STOPPED', label: 'Stopped' },
  // Redis discovery rows (no Candidate yet) — not counted in journey chips.
  { id: 'not_enrolled', label: 'Not enrolled' },
  // Enrolled only — Candidate.outreachSequenceStage + workflow run progress.
  { id: 'enrolled', label: 'Enrolled' },
] as const;

export type OutreachPeopleQueueFilter =
  | (typeof OUTREACH_PEOPLE_QUEUE_FILTERS)[number]['id']
  | (typeof CHAT_STATUS_QUEUE_FILTERS)[number]['id']
  | 'all';

const FOLLOW_UP_DUE_MS = 7 * 24 * 60 * 60 * 1000;

const AWAITING_REPLY_STAGES = new Set([
  'CONNECTION_ACCEPTED',
  'FOLLOW_UP_1',
  'FOLLOW_UP_2',
  'FOLLOW_UP_3',
  'WAITING_REPLY',
]);

// Touched at least once and silent: the cohort a second sender can pick up.
const CONTACTED_WITHOUT_REPLY_STAGES = new Set([
  'CONNECTION_SENT',
  'CONNECTION_IGNORED',
  'CONNECTION_ACCEPTED',
  'EMAIL_SENT',
  'INMAIL_SENT',
  'WHATSAPP_SENT',
  'WAITING_REPLY',
  'FAILED_NO_REPLY',
]);

// Replied, negotiating, booked or explicitly stopped — never re-touch these,
// in any round. Mirrors hasOutreachReply on the server.
const ENGAGED_STAGES = new Set([
  'REPLIED',
  'NEGOTIATING',
  'MEETING_BOOKED',
  'STOPPED',
]);

const isFollowUpDue = (resumeAt: string | null | undefined): boolean => {
  if (!isDefined(resumeAt)) {
    return false;
  }

  const resumeMs = new Date(resumeAt).getTime();

  return Number.isFinite(resumeMs) && resumeMs <= Date.now() + FOLLOW_UP_DUE_MS;
};

export const matchesOutreachPeopleQueueFilter = (
  person: OutreachPersonRow,
  filter: OutreachPeopleQueueFilter,
): boolean => {
  switch (filter) {
    case 'all':
      return true;
    case 'enrolled':
      return isDefined(person.candidateId);
    case 'not_enrolled':
      return !isDefined(person.candidateId);
    case 'needs_approval':
      return person.needsApproval === true;
    case 'workflow_failed':
      return person.workflowRunStatus === 'FAILED';
    case 'awaiting_reply':
      // Journey chips are enrolled-only; Redis discovery defaults to QUEUED.
      return (
        isDefined(person.candidateId) && AWAITING_REPLY_STAGES.has(person.stage)
      );
    case 'not_replied':
      // Handover cohort: reached out, never answered, still engaged elsewhere.
      return (
        isDefined(person.candidateId) &&
        (person.isInOutreachSequence === true
          ? CONTACTED_WITHOUT_REPLY_STAGES.has(person.stage) &&
            !ENGAGED_STAGES.has(person.stage)
          : person.candConversationStatus === 'WAITING') &&
        !isNonEmptyString(person.lastInboundAt)
      );
    case 'intent':
      return person.outreachConversationStage === 'INTENT';
    case 'follow_up_due':
      return isFollowUpDue(person.outreachResumeAt);
    case 'meeting_booked':
      return person.outreachConversationStage === 'MEETING_BOOKED';
    case 'not_interested':
      return person.outreachConversationStage === 'NOT_INTERESTED';
    case 'snoozed':
      return person.outreachConversationStage === 'SNOOZED';
    default:
      if (filter.startsWith('chat:')) {
        return `chat:${person.candConversationStatus}` === filter;
      }

      return person.isInOutreachSequence === true && person.stage === filter;
  }
};

// All = full tab; enrolled (CRM stage) float to the top so progress
// is not buried under Redis discovery rows that stay Queued.
export const resolveOutreachPeopleQueueRows = (
  people: OutreachPersonRow[],
  filter: OutreachPeopleQueueFilter,
): OutreachPersonRow[] => {
  const matched = people.filter((person) =>
    matchesOutreachPeopleQueueFilter(person, filter),
  );

  if (filter !== 'all') {
    return matched;
  }

  return [...matched].sort((left, right) => {
    const leftEnrolled = isDefined(left.candidateId) ? 0 : 1;
    const rightEnrolled = isDefined(right.candidateId) ? 0 : 1;

    return leftEnrolled - rightEnrolled;
  });
};
