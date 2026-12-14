import {
  CANDIDATE_CONVERSATION_STATUS_DEFINITIONS,
  CLASSIFIABLE_CANDIDATE_CONVERSATION_STATUS_VALUES,
  resolveNextCandidateConversationStatus,
} from '../candidateConversationStatus';

describe('candidate conversation statuses', () => {
  it('should keep every value that existing workspaces already store', () => {
    const values = CANDIDATE_CONVERSATION_STATUS_DEFINITIONS.map(
      (definition) => definition.value,
    );

    expect(values).toEqual(
      expect.arrayContaining([
        'ONLY_ADDED_NO_CONVERSATION',
        'CONVERSATION_STARTED_HAS_NOT_RESPONDED',
        'SHARED_JD_HAS_NOT_RESPONDED',
        'CANDIDATE_REFUSES_TO_RELOCATE',
        'STOPPED_RESPONDING_ON_QUESTIONS',
        'CANDIDATE_SALARY_OUT_OF_RANGE',
        'CANDIDATE_IS_KEEN_TO_CHAT',
        'CANDIDATE_HAS_FOLLOWED_UP_TO_SETUP_CHAT',
        'CANDIDATE_IS_RELUCTANT_TO_DISCUSS_COMPENSATION',
        'CANDIDATE_DECLINED_OPPORTUNITY',
        'CONVERSATION_CLOSED_TO_BE_CONTACTED',
      ]),
    );
    expect(new Set(values).size).toBe(values.length);
  });

  it('should not let the classifier return a status only the system knows', () => {
    expect(CLASSIFIABLE_CANDIDATE_CONVERSATION_STATUS_VALUES).not.toContain(
      'VIDEO_INTERVIEW_COMPLETED',
    );
  });

  // Enum option labels are rejected by the metadata validator when they
  // contain a comma, which fails the whole application manifest sync
  it('should keep every label free of commas', () => {
    for (const definition of CANDIDATE_CONVERSATION_STATUS_DEFINITIONS) {
      expect(definition.label).not.toContain(',');
    }
  });
});

describe('resolveNextCandidateConversationStatus', () => {
  it('should take the classifier result in the normal case', () => {
    expect(
      resolveNextCandidateConversationStatus({
        current: 'CONVERSATION_STARTED_HAS_NOT_RESPONDED',
        proposed: 'CANDIDATE_IS_KEEN_TO_CHAT',
      }),
    ).toBe('CANDIDATE_IS_KEEN_TO_CHAT');
  });

  it('should hold an open recruiter question until it is answered', () => {
    expect(
      resolveNextCandidateConversationStatus({
        current: 'CANDIDATE_HAS_QUESTION_FOR_RECRUITER',
        proposed: 'CANDIDATE_IS_KEEN_TO_CHAT',
        hasOpenRecruiterQuestion: true,
      }),
    ).toBe('CANDIDATE_HAS_QUESTION_FOR_RECRUITER');
  });

  it('should keep a booked interview over an earlier-stage reading', () => {
    expect(
      resolveNextCandidateConversationStatus({
        current: 'INTERVIEW_SCHEDULED',
        proposed: 'CANDIDATE_IS_KEEN_TO_CHAT',
        hasBookedInterview: true,
      }),
    ).toBe('INTERVIEW_SCHEDULED');
  });

  it('should let a reschedule request through a booked interview', () => {
    expect(
      resolveNextCandidateConversationStatus({
        current: 'INTERVIEW_SCHEDULED',
        proposed: 'INTERVIEW_RESCHEDULE_REQUESTED',
        hasBookedInterview: true,
      }),
    ).toBe('INTERVIEW_RESCHEDULE_REQUESTED');
  });

  it('should not move back past a status the system set', () => {
    expect(
      resolveNextCandidateConversationStatus({
        current: 'VIDEO_INTERVIEW_COMPLETED',
        proposed: 'VIDEO_INTERVIEW_SHARED',
      }),
    ).toBe('VIDEO_INTERVIEW_COMPLETED');
  });

  it('should always accept a closing status', () => {
    expect(
      resolveNextCandidateConversationStatus({
        current: 'INTERVIEW_SCHEDULED',
        proposed: 'CANDIDATE_OPTED_OUT',
        hasBookedInterview: true,
        hasOpenRecruiterQuestion: true,
      }),
    ).toBe('CANDIDATE_OPTED_OUT');
  });

  it('should keep the current status when the proposal is unknown', () => {
    expect(
      resolveNextCandidateConversationStatus({
        current: 'CANDIDATE_IS_KEEN_TO_CHAT',
        proposed: 'SOMETHING_ELSE',
      }),
    ).toBe('CANDIDATE_IS_KEEN_TO_CHAT');
  });

  it('should hold a recruiter correction until the candidate speaks again', () => {
    expect(
      resolveNextCandidateConversationStatus({
        current: 'CANDIDATE_ASKED_TO_CONNECT_LATER',
        proposed: 'CANDIDATE_IS_KEEN_TO_CHAT',
        currentStatusSource: 'recruiter',
        hasNewCandidateMessage: false,
      }),
    ).toBe('CANDIDATE_ASKED_TO_CONNECT_LATER');
  });

  it('should let the classifier move on once the candidate has spoken', () => {
    expect(
      resolveNextCandidateConversationStatus({
        current: 'CANDIDATE_ASKED_TO_CONNECT_LATER',
        proposed: 'CANDIDATE_IS_KEEN_TO_CHAT',
        currentStatusSource: 'recruiter',
        hasNewCandidateMessage: true,
      }),
    ).toBe('CANDIDATE_IS_KEEN_TO_CHAT');
  });

  it('should not hold a status the classifier itself set', () => {
    expect(
      resolveNextCandidateConversationStatus({
        current: 'CANDIDATE_ASKED_TO_CONNECT_LATER',
        proposed: 'CANDIDATE_IS_KEEN_TO_CHAT',
        currentStatusSource: 'classifier',
      }),
    ).toBe('CANDIDATE_IS_KEEN_TO_CHAT');
  });

  it('should still accept a closing status over a recruiter correction', () => {
    expect(
      resolveNextCandidateConversationStatus({
        current: 'CANDIDATE_ASKED_TO_CONNECT_LATER',
        proposed: 'CANDIDATE_OPTED_OUT',
        currentStatusSource: 'recruiter',
      }),
    ).toBe('CANDIDATE_OPTED_OUT');
  });
});
