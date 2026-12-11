import { classifyCandidateNews } from 'src/engine/core-modules/recruiter-agent/utils/classify-candidate-news.util';

const base = {
  id: 'c1',
  name: 'Asha Rao',
  projectId: 'p1',
  status: 'SOURCED',
  candConversationStatus: 'CONVERSATION_STARTED_HAS_NOT_RESPONDED',
  candidateFlags: {},
};

describe('classifyCandidateNews', () => {
  it('should note interest without starting a turn', () => {
    expect(
      classifyCandidateNews(base, {
        ...base,
        candConversationStatus: 'CANDIDATE_IS_KEEN_TO_CHAT',
      }),
    ).toEqual([
      {
        kind: 'note',
        line: 'Asha Rao (candidateId: c1) is now "Interested, Screening Pending" (CANDIDATE_IS_KEEN_TO_CHAT).',
      },
    ]);
  });

  it('should start a turn with the question when the candidate needs the recruiter', () => {
    const news = classifyCandidateNews(base, {
      ...base,
      candConversationStatus: 'CANDIDATE_HAS_QUESTION_FOR_RECRUITER',
      candidateFlags: {
        awaitingHuman: {
          state: 'awaiting_human',
          question: 'Is the salary negotiable?',
          askedAt: '2026-12-11T10:00:00.000Z',
        },
      },
    });

    expect(news).toHaveLength(1);
    expect(news[0].kind).toBe('turn');
    expect(news[0].line).toContain('Is the salary negotiable?');
  });

  it('should start a turn with the time when an interview is scheduled', () => {
    const news = classifyCandidateNews(base, {
      ...base,
      candConversationStatus: 'INTERVIEW_SCHEDULED',
      candidateFlags: {
        bookedSlot: {
          start: '2026-12-15T05:30:00.000Z',
          end: '2026-12-15T06:00:00.000Z',
          timeZone: 'Asia/Kolkata',
          roundId: 'r1',
          bookedAt: '2026-12-11T10:00:00.000Z',
        },
      },
    });

    expect(news[0].kind).toBe('turn');
    expect(news[0].line).toContain('2026-12-15T05:30:00.000Z');
  });

  it('should start a turn when screening is complete', () => {
    expect(
      classifyCandidateNews(base, {
        ...base,
        candConversationStatus: 'CONVERSATION_CLOSED_TO_BE_CONTACTED',
      })[0].kind,
    ).toBe('turn');
  });

  it('should stay quiet for statuses that are only noise', () => {
    expect(
      classifyCandidateNews(
        { ...base, candConversationStatus: 'ONLY_ADDED_NO_CONVERSATION' },
        base,
      ),
    ).toEqual([]);
  });

  it('should report nothing when no watched value changed', () => {
    expect(classifyCandidateNews(base, { ...base })).toEqual([]);
  });
});
