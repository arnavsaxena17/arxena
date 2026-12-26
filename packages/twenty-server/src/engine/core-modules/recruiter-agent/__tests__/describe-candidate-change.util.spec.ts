import { describeCandidateChange } from 'src/engine/core-modules/recruiter-agent/utils/describe-candidate-change.util';

const candidate = {
  id: 'c1',
  name: 'Asha Rao',
  projectId: 'p1',
  candConversationStatus: 'CANDIDATE_IS_KEEN_TO_CHAT',
  candidateFlags: {},
  otherFields: { fitmentOutcome: 'pass', fitmentScore: 80 },
  updatedAt: '2026-12-11T10:00:00.000Z',
};

describe('describeCandidateChange', () => {
  it('should say nothing when nothing the agent cares about changed', () => {
    expect(describeCandidateChange(candidate, { ...candidate })).toBeNull();
  });

  it('should wake the agent with the new status and the reason', () => {
    const event = describeCandidateChange(candidate, {
      ...candidate,
      candConversationStatus: 'CONVERSATION_CLOSED',
      rejectionReason: 'wants 60 against 45',
    });

    expect(event?.isQuiet).toBe(false);
    expect(event?.text).toContain('Asha Rao (candidateId: c1)');
    expect(event?.text).toContain('CONVERSATION_CLOSED');
    expect(event?.text).toContain('wants 60 against 45');
  });

  it('should not report a status the recruiter just set', () => {
    expect(
      describeCandidateChange(candidate, {
        ...candidate,
        candConversationStatus: 'CONVERSATION_CLOSED',
        candidateFlags: {
          statusSource: 'recruiter',
          statusSetAt: '2026-12-11T10:00:00.000Z',
        },
      }),
    ).toBeNull();
  });

  it('should pass on a question the candidate is waiting on', () => {
    const event = describeCandidateChange(candidate, {
      ...candidate,
      candidateFlags: {
        awaitingHuman: {
          state: 'awaiting_human',
          question: 'Is relocation paid?',
          askedAt: '2026-12-11T10:00:00.000Z',
        },
      },
    });

    expect(event).toMatchObject({ isQuiet: false });
    expect(event?.text).toContain('Is relocation paid?');
  });

  it('should only wake the agent when the fitment outcome changes', () => {
    const scored = (fitmentOutcome: string, fitmentScore: number) =>
      describeCandidateChange(candidate, {
        ...candidate,
        otherFields: { fitmentOutcome, fitmentScore },
      });

    expect(scored('pass', 75)?.isQuiet).toBe(true);
    expect(scored('fail', 30)?.isQuiet).toBe(false);
  });
});
