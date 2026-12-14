import { buildLaneBrief } from 'src/engine/core-modules/recruiter-agent/utils/build-lane-brief.util';

describe('buildLaneBrief', () => {
  it('should carry the recruiter instructions verbatim', () => {
    const brief = buildLaneBrief({
      project: {
        name: 'Plant Head',
        specificCriteria:
          '2026-12-01: salary max 18L\n2026-12-02: no relocation',
      },
      candidate: { name: 'Asha Rao' },
      stage: 'startChat',
    });

    expect(brief).toContain('salary max 18L');
    expect(brief).toContain('no relocation');
    expect(brief).toContain('override anything you infer');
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
});
