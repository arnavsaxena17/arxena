import { classifyCandidateNews } from 'src/engine/core-modules/recruiter-agent/utils/classify-candidate-news.util';

const base = {
  id: 'c1',
  name: 'Asha Rao',
  projectId: 'p1',
  status: 'SOURCED',
  candConversationStatus: 'ONLY_ADDED_NO_CONVERSATION',
  candidateFlags: {},
};

describe('classifyCandidateNews', () => {
  it('should note interest without starting a turn', () => {
    expect(
      classifyCandidateNews(base, { ...base, status: 'INTERESTED' }),
    ).toEqual([
      { kind: 'note', line: 'Asha Rao (candidateId: c1) is interested.' },
    ]);
  });

  it('should start a turn when the candidate needs a human', () => {
    const news = classifyCandidateNews(base, {
      ...base,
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

  it('should start a turn when an interview slot is booked', () => {
    const news = classifyCandidateNews(base, {
      ...base,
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

    expect(news.map((item) => item.kind)).toEqual(['turn']);
  });

  it('should report nothing when no watched value changed', () => {
    expect(classifyCandidateNews(base, { ...base })).toEqual([]);
  });

  it('should note a candidate who has not replied', () => {
    expect(
      classifyCandidateNews(base, {
        ...base,
        candConversationStatus: 'CONVERSATION_STARTED_HAS_NOT_RESPONDED',
      }),
    ).toEqual([
      { kind: 'note', line: 'Asha Rao (candidateId: c1) has not replied.' },
    ]);
  });
});
