import { LANE_TURN_CANCELLED } from 'src/engine/core-modules/recruiter-agent/constants/lane-turn-cancelled.constant';
import { describeCandidateChange } from 'src/engine/core-modules/recruiter-agent/utils/describe-candidate-change.util';

const candidate = {
  id: 'c1',
  name: 'Asha Rao',
  projectId: 'p1',
  candConversationStatus: 'TALKING',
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
      candConversationStatus: 'CLOSED',
      rejectionReason: 'wants 60 against 45',
    });

    expect(event?.isQuiet).toBe(false);
    expect(event?.text).toContain('Asha Rao (candidateId: c1)');
    expect(event?.text).toContain('CLOSED');
    expect(event?.text).toContain('wants 60 against 45');
  });

  it('should not report a status the recruiter just set', () => {
    expect(
      describeCandidateChange(candidate, {
        ...candidate,
        candConversationStatus: 'CLOSED',
        candidateFlags: {
          statusSource: 'recruiter',
          statusSetAt: '2026-12-11T10:00:00.000Z',
        },
      }),
    ).toBeNull();
  });

  it('should not report a booking twice, as its own news carries the time', () => {
    const booked = {
      ...candidate,
      candConversationStatus: 'INTERVIEW',
      candidateFlags: {
        statusSource: 'system',
        bookedSlot: {
          start: '2026-12-15T11:00:00+05:30',
          end: '2026-12-15T11:30:00+05:30',
          timeZone: 'Asia/Kolkata',
          roundId: 'r1',
          bookedAt: '2026-12-11T10:00:00.000Z',
        },
      },
    };

    expect(describeCandidateChange(candidate, booked)).toBeNull();
    // A status that moves to scheduled without a new booking is still news
    expect(
      describeCandidateChange(
        { ...booked, candConversationStatus: 'TALKING' },
        booked,
      )?.text,
    ).toContain('INTERVIEW');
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

  it('should not report a message the main agent called off itself', () => {
    const withTurn = (state: string, error?: string) => ({
      ...candidate,
      candidateFlags: {
        laneTurns: [
          {
            turnId: 't1',
            stage: 'startChat',
            reason: 'stage_start',
            requestedAt: '2026-12-11T10:00:00.000Z',
            updatedAt: '2026-12-11T10:00:00.000Z',
            state,
            error,
          },
        ],
      },
    });

    expect(
      describeCandidateChange(
        withTurn('queued'),
        withTurn('failed', LANE_TURN_CANCELLED),
      ),
    ).toBeNull();
    expect(
      describeCandidateChange(withTurn('queued'), withTurn('failed', 'blocked'))
        ?.text,
    ).toContain('blocked');
  });
});
