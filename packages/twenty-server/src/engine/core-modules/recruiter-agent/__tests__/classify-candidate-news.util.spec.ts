import { renderCandidateLaneEvent } from 'twenty-shared/arx';

import { classifyCandidateNews } from 'src/engine/core-modules/recruiter-agent/utils/classify-candidate-news.util';

const base = {
  id: 'c1',
  name: 'Asha Rao',
  projectId: 'p1',
  candConversationStatus: 'CONVERSATION_STARTED_HAS_NOT_RESPONDED',
  candidateFlags: {},
};

describe('classifyCandidateNews', () => {
  it('should note interest without starting a turn', () => {
    const events = classifyCandidateNews(base, {
      ...base,
      candConversationStatus: 'CANDIDATE_IS_KEEN_TO_CHAT',
    });

    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({
      kind: 'status',
      attention: 'note',
      candidateId: 'c1',
      projectId: 'p1',
      status: 'CANDIDATE_IS_KEEN_TO_CHAT',
      previousStatus: 'CONVERSATION_STARTED_HAS_NOT_RESPONDED',
    });
  });

  it('should start a turn with the question when the candidate needs the recruiter', () => {
    const events = classifyCandidateNews(base, {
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

    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({
      kind: 'question_asked',
      attention: 'turn',
      question: 'Is the salary negotiable?',
    });
    expect(renderCandidateLaneEvent(events[0])).toContain(
      'Is the salary negotiable?',
    );
  });

  it('should start a turn with the slot when an interview is scheduled', () => {
    const events = classifyCandidateNews(base, {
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

    expect(events[0]).toMatchObject({
      kind: 'interview_booked',
      attention: 'turn',
      slot: { start: '2026-12-15T05:30:00.000Z', timeZone: 'Asia/Kolkata' },
    });
  });

  it('should start a turn when screening is complete', () => {
    expect(
      classifyCandidateNews(base, {
        ...base,
        candConversationStatus: 'SCREENING_COMPLETE',
      })[0],
    ).toMatchObject({ kind: 'status', attention: 'turn' });
  });

  it('should say why a conversation closed', () => {
    const [event] = classifyCandidateNews(base, {
      ...base,
      candConversationStatus: 'CONVERSATION_CLOSED',
      rejectionReason: 'The candidate will not move from Pune: his parents live there.',
    });

    expect(renderCandidateLaneEvent(event)).toContain(
      'The candidate will not move from Pune: his parents live there.',
    );
  });

  it('should report an opt-out as its own kind', () => {
    expect(
      classifyCandidateNews(base, {
        ...base,
        candConversationStatus: 'CANDIDATE_OPTED_OUT',
      })[0],
    ).toMatchObject({ kind: 'opted_out', attention: 'note' });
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

  it('should give the same fact the same event id', () => {
    const after = {
      ...base,
      candConversationStatus: 'CANDIDATE_IS_KEEN_TO_CHAT' as const,
    };

    expect(classifyCandidateNews(base, after)[0].eventId).toBe(
      classifyCandidateNews(base, after)[0].eventId,
    );
  });
});

describe('classifyCandidateNews on a fitment move', () => {
  const scored = (
    outcome: 'pass' | 'fail' | 'unknown',
    score: number,
    stage: string,
    reason?: string,
  ) => ({
    ...base,
    otherFields: {
      fitmentOutcome: outcome,
      fitmentScore: score,
      fitmentStage: stage,
      ...(reason && { fitmentReason: reason }),
    },
  });

  it('should note a score that moved inside the same outcome', () => {
    const events = classifyCandidateNews(
      scored('pass', 62, 'snapshot'),
      scored('pass', 81, 'profile'),
    );

    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({
      kind: 'fitment',
      attention: 'note',
      fitment: {
        outcome: 'pass',
        score: 81,
        previousOutcome: 'pass',
        previousScore: 62,
        stage: 'profile',
      },
    });
  });

  it('should start a turn when the outcome flips', () => {
    const events = classifyCandidateNews(
      scored('pass', 81, 'profile'),
      scored('fail', 40, 'cv', 'CV shows no plant experience'),
    );

    expect(events[0]).toMatchObject({ kind: 'fitment', attention: 'turn' });
    expect(renderCandidateLaneEvent(events[0])).toContain(
      'CV shows no plant experience',
    );
  });

  it('should start a turn when an unknown becomes a pass', () => {
    expect(
      classifyCandidateNews(
        scored('unknown', 50, 'snapshot'),
        scored('pass', 90, 'conversation'),
      )[0],
    ).toMatchObject({ kind: 'fitment', attention: 'turn' });
  });

  it('should stay quiet when the first score lands', () => {
    expect(classifyCandidateNews(base, scored('pass', 81, 'profile'))).toEqual(
      [],
    );
  });

  it('should stay quiet when the score is unchanged', () => {
    expect(
      classifyCandidateNews(
        scored('pass', 81, 'profile'),
        scored('pass', 81, 'profile'),
      ),
    ).toEqual([]);
  });

  it('should read a legacy 0..1 score as a percentage', () => {
    const events = classifyCandidateNews(
      { ...base, otherFields: { fitmentOutcome: 'pass', fitmentScore: 0.62 } },
      scored('pass', 81, 'profile'),
    );

    expect(events[0].fitment?.previousScore).toBe(62);
  });
});

describe('classifyCandidateNews on a lane turn that never sent', () => {
  const laneTurn = (overrides: Record<string, unknown> = {}) => ({
    turnId: 't1',
    stage: 'startMeetingSchedulingChat',
    reason: 'stage_start',
    requestedAt: '2026-12-14T09:39:47.000Z',
    state: 'queued',
    updatedAt: '2026-12-14T09:39:47.000Z',
    ...overrides,
  });

  it('should wake the agent when a queued turn ends without a message', () => {
    const events = classifyCandidateNews(
      { ...base, candidateFlags: { laneTurns: [laneTurn()] } },
      {
        ...base,
        candidateFlags: {
          laneTurns: [
            laneTurn({
              state: 'failed',
              error: 'The candidate chat chose not to reply (#DONTRESPOND#).',
            }),
          ],
        },
      },
    );

    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({
      kind: 'turn_failed',
      attention: 'turn',
      stage: 'startMeetingSchedulingChat',
      reason: 'The candidate chat chose not to reply (#DONTRESPOND#).',
    });
    expect(renderCandidateLaneEvent(events[0])).toContain(
      'did not get a message',
    );
  });

  it('should stay quiet when the turn actually went out', () => {
    expect(
      classifyCandidateNews(
        { ...base, candidateFlags: { laneTurns: [laneTurn()] } },
        {
          ...base,
          candidateFlags: { laneTurns: [laneTurn({ state: 'sent' })] },
        },
      ),
    ).toEqual([]);
  });

  it('should not report the same failed turn twice', () => {
    const failed = laneTurn({ state: 'failed', error: 'stopped' });

    expect(
      classifyCandidateNews(
        { ...base, candidateFlags: { laneTurns: [failed] } },
        { ...base, candidateFlags: { laneTurns: [failed] } },
      ),
    ).toEqual([]);
  });

  it('should report an interview as held when the scheduling stage completes', () => {
    const events = classifyCandidateNews(
      { ...base, candidateFlags: { startMeetingSchedulingChat: true } },
      {
        ...base,
        candidateFlags: {
          startMeetingSchedulingChat: true,
          startMeetingSchedulingChatCompleted: true,
          bookedSlot: {
            start: '2026-12-20T05:30:00.000Z',
            end: '2026-12-20T06:00:00.000Z',
            timeZone: 'Asia/Kolkata',
            roundId: 'r1',
            bookedAt: '2026-12-12T10:00:00.000Z',
          },
        },
      },
    );

    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({
      kind: 'interview_held',
      attention: 'note',
      stage: 'startMeetingSchedulingChat',
    });
    expect(renderCandidateLaneEvent(events[0])).toContain('had the interview');
  });

  it('should report a completed screening stage as a stage completion', () => {
    const events = classifyCandidateNews(
      { ...base, candidateFlags: { startChat: true } },
      {
        ...base,
        candidateFlags: { startChat: true, startChatCompleted: true },
      },
    );

    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({
      kind: 'stage_completed',
      attention: 'note',
      stage: 'startChat',
    });
  });

  it('should note a scheduled action and then its firing', () => {
    const scheduled = classifyCandidateNews(
      { ...base, candidateFlags: {} },
      {
        ...base,
        candidateFlags: {
          wakeUps: [
            {
              kind: 'scheduled_action',
              at: '2026-12-15T10:00:00.000Z',
              scheduledAt: '2026-12-14T10:00:00.000Z',
              note: 'Send the video interview link',
            },
          ],
        },
      },
    );

    expect(scheduled).toHaveLength(1);
    expect(scheduled[0]).toMatchObject({
      kind: 'action_scheduled',
      attention: 'note',
      at: '2026-12-15T10:00:00.000Z',
      reason: 'Send the video interview link',
    });

    const fired = classifyCandidateNews(
      {
        ...base,
        candidateFlags: {
          wakeUps: [
            {
              kind: 'scheduled_action',
              at: '2026-12-15T10:00:00.000Z',
              scheduledAt: '2026-12-14T10:00:00.000Z',
              note: 'Send the video interview link',
            },
          ],
        },
      },
      { ...base, candidateFlags: { wakeUps: [] } },
    );

    expect(fired).toHaveLength(1);
    expect(fired[0]).toMatchObject({ kind: 'action_fired', attention: 'note' });
  });
});
