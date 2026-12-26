import { buildLaneBrief } from 'src/engine/core-modules/recruiter-agent/utils/build-lane-brief.util';

describe('buildLaneBrief', () => {
  it('should carry the approved candidate guidance verbatim', () => {
    const brief = buildLaneBrief({
      project: { name: 'Plant Head' },
      candidateGuidance:
        '2026-12-01: six-day week\n2026-12-02: no relocation support',
      candidate: { name: 'Asha Rao' },
      stage: 'startChat',
    });

    expect(brief).toContain('six-day week');
    expect(brief).toContain('no relocation support');
    expect(brief).toContain('override anything you infer');
  });

  it('should leave the internal criteria out of the candidate chat', () => {
    const project = {
      name: 'Plant Head',
      specificCriteria: 'salary max 18L',
      talentConsiderations: 'prefers ex-cement',
    };
    const brief = buildLaneBrief({ project, stage: 'startChat' });

    expect(brief).toContain('Plant Head');
    expect(brief).not.toContain('18L');
    expect(brief).not.toContain('ex-cement');
  });

  it('should list the offered slots and forbid inventing a time', () => {
    const brief = buildLaneBrief({
      candidate: {
        candidateFlags: {
          interviewRound: {
            roundId: 'r1',
            slots: [
              {
                start: '2026-12-15T11:00:00+05:30',
                end: '2026-12-15T11:30:00+05:30',
                timeZone: 'Asia/Kolkata',
              },
            ],
          },
        },
      },
      stage: 'startMeetingSchedulingChat',
    });

    expect(brief).toContain('2026-12-15T11:00:00+05:30');
    expect(brief).toContain('the only times you may confirm');
  });

  it('should say no slots were offered rather than leaving it blank', () => {
    const brief = buildLaneBrief({
      candidate: { candidateFlags: {} },
      stage: 'startMeetingSchedulingChat',
    });

    expect(brief).toContain('No slots have been offered yet');
  });

  it('should surface the open recruiter question', () => {
    const brief = buildLaneBrief({
      candidate: {
        candidateFlags: {
          awaitingHuman: {
            state: 'awaiting_human',
            question: 'Is the salary negotiable?',
            askedAt: '2026-12-14T10:00:00.000Z',
          },
        },
      },
    });

    expect(brief).toContain('Is the salary negotiable?');
    expect(brief).toContain('Do not answer it yourself');
  });

  it('should include the directive the turn was queued with', () => {
    const brief = buildLaneBrief({
      candidate: { candidateFlags: {} },
      directive: 'Tell him the client moved the interview to Monday',
    });

    expect(brief).toContain('moved the interview to Monday');
  });

  it('should say who set the status', () => {
    const briefFor = (statusSource: string) =>
      buildLaneBrief({
        candidate: {
          candConversationStatus: 'SCREENING_COMPLETE',
          candidateFlags: { statusSource },
        },
        stage: 'startChat',
      });

    expect(briefFor('recruiter')).toContain('set by the recruiter');
    expect(briefFor('candidate_chat')).toContain('set by you');
  });
});
