import {
  type CandidateConversationStatusGroup,
  getCandidateConversationStatusDefinition,
  normalizeFitmentScore,
} from 'twenty-shared/arx';

import { type OutreachPersonRow } from '@/outreach-home/types/outreach-home.types';
import { readRawJsonValue } from '@/outreach-home/utils/outreach-table-layout.util';

export const CHAT_GROUP_ATTENTION_ORDER: Record<
  CandidateConversationStatusGroup,
  number
> = {
  needs_recruiter: 0,
  in_progress: 1,
  interview: 2,
  awaiting_reply: 3,
  not_started: 4,
  closed: 5,
};

const REPLIED_STAGES = new Set(['REPLIED', 'NEGOTIATING']);

const getChatGroup = (
  person: OutreachPersonRow,
): CandidateConversationStatusGroup => {
  if (person.needsApproval === true) {
    return 'needs_recruiter';
  }

  const chatGroup =
    getCandidateConversationStatusDefinition(person.candConversationStatus)
      ?.group ?? 'not_started';

  // A sequence without a bot chat keeps its progress in the stage
  if (chatGroup !== 'not_started' || person.isInOutreachSequence !== true) {
    return chatGroup;
  }

  if (person.stage === 'STOPPED') {
    return 'closed';
  }

  if (person.stage === 'MEETING_BOOKED') {
    return 'interview';
  }

  return REPLIED_STAGES.has(person.stage) ? 'in_progress' : 'awaiting_reply';
};

// Phone order: whoever waits on the recruiter first, then the latest
// conversations, then the best fit among people nobody has written to
export const sortPeopleByAttention = (
  people: OutreachPersonRow[],
): OutreachPersonRow[] =>
  people
    .map((person) => ({
      person,
      order: CHAT_GROUP_ATTENTION_ORDER[getChatGroup(person)],
      lastMessageAt: new Date(person.lastMessage?.at || 0).getTime() || 0,
      score:
        normalizeFitmentScore(
          readRawJsonValue(person, 'otherFields.fitmentScore'),
        ) ?? -1,
    }))
    .sort(
      (left, right) =>
        left.order - right.order ||
        right.lastMessageAt - left.lastMessageAt ||
        right.score - left.score,
    )
    .map(({ person }) => person);
