import { type CandidateConversationStatus } from 'twenty-shared/arx';

// Only for carrying stored rows over when the metadata sync drops these
// options. Delete it, with the stash in ArxenaStandardApplicationService, once
// every workspace is upgraded.
// A longer name comes before one it contains: stored prompts are renamed by text,
// in this order.
export const RETIRED_CANDIDATE_CONVERSATION_STATUSES: Record<
  string,
  {
    status: CandidateConversationStatus;
    rejectionReason?: string;
    // What the old status said beyond the new one, kept as the status note
    note?: string;
  }
> = {
  SHARED_JD_HAS_NOT_RESPONDED: {
    status: 'WAITING',
    note: 'JD shared, no reply yet.',
  },
  CANDIDATE_IS_RELUCTANT_TO_DISCUSS_COMPENSATION: {
    status: 'TALKING',
    note: 'Interested, but will not share salary in chat.',
  },
  CONVERSATION_CLOSED_TO_BE_CONTACTED: {
    status: 'NEEDS_RECRUITER',
    note: 'Screening complete.',
  },
  CANDIDATE_SALARY_OUT_OF_RANGE: {
    status: 'CLOSED',
    rejectionReason: "The candidate's salary is outside the project's range.",
  },
  CANDIDATE_REFUSES_TO_RELOCATE: {
    status: 'CLOSED',
    rejectionReason: 'The candidate will not move to the job location.',
  },
  CANDIDATE_DECLINED_OPPORTUNITY: {
    status: 'CLOSED',
    rejectionReason:
      'The candidate declined the role or was disqualified by a screening answer.',
  },
  ONLY_ADDED_NO_CONVERSATION: {
    status: 'NOT_CONTACTED',
  },
  CONVERSATION_STARTED_HAS_NOT_RESPONDED: {
    status: 'WAITING',
    note: 'No reply yet.',
  },
  CANDIDATE_ASKED_TO_CONNECT_LATER: {
    status: 'WAITING',
    note: 'Asked to be contacted later.',
  },
  CANDIDATE_IS_KEEN_TO_CHAT: {
    status: 'TALKING',
    note: 'Interested, questions still open.',
  },
  STOPPED_RESPONDING_ON_QUESTIONS: {
    status: 'WAITING',
    note: 'Went quiet part-way through the questions.',
  },
  CANDIDATE_HAS_QUESTION_FOR_RECRUITER: {
    status: 'NEEDS_RECRUITER',
    note: 'Asked something only the recruiter can answer.',
  },
  CANDIDATE_HAS_FOLLOWED_UP_TO_SETUP_CHAT: {
    status: 'NEEDS_RECRUITER',
    note: 'Wants to talk or chased for an update.',
  },
  SCREENING_COMPLETE: {
    status: 'NEEDS_RECRUITER',
    note: 'Screening complete.',
  },
  VIDEO_INTERVIEW_SHARED: {
    status: 'INTERVIEW',
    note: 'Video interview link sent.',
  },
  VIDEO_INTERVIEW_COMPLETED: {
    status: 'INTERVIEW',
    note: 'Video interview done.',
  },
  INTERVIEW_SLOTS_SHARED: {
    status: 'INTERVIEW',
    note: 'Interview times shared, none picked yet.',
  },
  INTERVIEW_RESCHEDULE_REQUESTED: {
    status: 'INTERVIEW',
    note: 'Asked for another interview time.',
  },
  INTERVIEW_SCHEDULED: {
    status: 'INTERVIEW',
    note: 'Interview time confirmed.',
  },
  CONVERSATION_CLOSED: {
    status: 'CLOSED',
  },
};
