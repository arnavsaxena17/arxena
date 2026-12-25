import { type CandidateConversationStatus } from 'twenty-shared/arx';

// Only for carrying stored rows over when the metadata sync drops these
// options. Delete it, with the stash in ArxenaStandardApplicationService, once
// every workspace is upgraded.
export const RETIRED_CANDIDATE_CONVERSATION_STATUSES: Record<
  string,
  { status: CandidateConversationStatus; rejectionReason?: string }
> = {
  SHARED_JD_HAS_NOT_RESPONDED: {
    status: 'CONVERSATION_STARTED_HAS_NOT_RESPONDED',
  },
  CANDIDATE_IS_RELUCTANT_TO_DISCUSS_COMPENSATION: {
    status: 'CANDIDATE_IS_KEEN_TO_CHAT',
  },
  CONVERSATION_CLOSED_TO_BE_CONTACTED: { status: 'SCREENING_COMPLETE' },
  CANDIDATE_SALARY_OUT_OF_RANGE: {
    status: 'CONVERSATION_CLOSED',
    rejectionReason: "The candidate's salary is outside the project's range.",
  },
  CANDIDATE_REFUSES_TO_RELOCATE: {
    status: 'CONVERSATION_CLOSED',
    rejectionReason: 'The candidate will not move to the job location.',
  },
  // The old status also covered candidates disqualified by a screening answer
  CANDIDATE_DECLINED_OPPORTUNITY: {
    status: 'CONVERSATION_CLOSED',
    rejectionReason:
      'The candidate declined the role or was disqualified by a screening answer.',
  },
};
