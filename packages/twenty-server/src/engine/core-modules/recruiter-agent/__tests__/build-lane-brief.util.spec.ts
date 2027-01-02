import { buildLaneBrief } from 'src/engine/core-modules/recruiter-agent/utils/build-lane-brief.util';

describe('buildLaneBrief', () => {
  it('should carry the approved candidate guidance verbatim', () => {
    const brief = buildLaneBrief({
      project: { name: 'Plant Head' },
      candidateGuidance:
        '2026-12-01: six-day week\n2026-12-02: no relocation support',
      candidate: { name: 'Asha Rao' },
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
    const brief = buildLaneBrief({ project });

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
    });

    expect(brief).toContain('2026-12-15T11:00:00+05:30');
    expect(brief).toContain('the only times you may confirm');
  });

  it('should say no slots were offered rather than leaving it blank', () => {
    const brief = buildLaneBrief({
      candidate: { candidateFlags: {} },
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

  it('should show the goal the main agent set and the status note', () => {
    const brief = buildLaneBrief({
      candidate: {
        candConversationStatus: 'WAITING',
        candidateFlags: {
          goal: 'get the video interview recorded',
          statusNote: 'asked to be called next week',
        },
      },
    });

    expect(brief).toContain('Goal: get the video interview recorded');
    expect(brief).toContain('WAITING, asked to be called next week');
  });

  it('should name each pending follow-up so the chat can close it', () => {
    const at = '2026-12-15T11:00:00.000Z';
    const brief = buildLaneBrief({
      candidate: {
        candidateFlags: {
          wakeUps: [
            { kind: 'chat_follow_up', at, scheduledAt: at, note: 'ask again' },
          ],
        },
      },
    });

    expect(brief).toContain(
      `ask again (reminderId: chat_follow_up:${Date.parse(at)})`,
    );
  });

  it('should say which files and phone number are on record', () => {
    const brief = buildLaneBrief({
      candidate: { people: { phones: { primaryPhoneNumber: '9800000000' } } },
      fileNames: ['Asha Rao - CV.pdf'],
    });

    expect(brief).toContain('Files: Asha Rao - CV.pdf');
    expect(brief).toContain('Phone number: yes');
    expect(buildLaneBrief({})).toContain('Files: none, so no CV yet');
    expect(buildLaneBrief({})).toContain('Phone number: none');
  });

  it('should say who set the status', () => {
    const briefFor = (statusSource: string) =>
      buildLaneBrief({
        candidate: {
          candConversationStatus: 'NEEDS_RECRUITER',
          candidateFlags: { statusSource },
        },
      });

    expect(briefFor('recruiter')).toContain('set by the recruiter');
    expect(briefFor('candidate_chat')).toContain('set by you');
  });
});
