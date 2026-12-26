import {
  CandidateLaneService,
  resolveRunningStage,
} from 'src/engine/core-modules/recruiter-agent/services/candidate-lane.service';

const WORKSPACE_ID = '20202020-1c25-4d02-bf25-6aeccf7ea419';

const build = ({ candidateFlags = {} as Record<string, unknown> } = {}) => {
  const candidate: Record<string, unknown> = {
    id: 'c1',
    name: 'Asha Rao',
    projectId: 'p1',
    candConversationStatus: 'CANDIDATE_IS_KEEN_TO_CHAT',
    candidateFlags,
  };

  const repository = {
    find: jest.fn().mockResolvedValue([]),
    findOne: jest.fn(async () => candidate),
    update: jest.fn(async (_id: string, patch: Record<string, unknown>) => {
      Object.assign(candidate, patch);
    }),
  };

  const cache = {
    setIfAbsent: jest.fn().mockResolvedValue(true),
    del: jest.fn().mockResolvedValue(undefined),
  };
  const messageQueueService = { add: jest.fn().mockResolvedValue(undefined) };

  const service = new CandidateLaneService(
    messageQueueService as never,
    {
      executeInWorkspaceContext: async (callback: () => Promise<unknown>) =>
        callback(),
      getRepository: async () => repository,
    } as never,
    {} as never,
    {} as never,
    {} as never,
    {} as never,
    {} as never,
    {} as never,
    cache as never,
    {} as never,
  );

  return { service, candidate, cache, messageQueueService, repository };
};

const turn = (overrides: Record<string, unknown> = {}) => ({
  turnId: 't1',
  stage: 'startChat',
  reason: 'stage_start',
  requestedAt: new Date().toISOString(),
  state: 'queued',
  updatedAt: new Date().toISOString(),
  ...overrides,
});

describe('CandidateLaneService lane turns', () => {
  it('should report a turn as sent once the lane has written the reply', async () => {
    const { service, candidate } = build({
      candidateFlags: { laneTurns: [turn()] },
    });

    await service.markLaneTurnSent({
      workspaceId: WORKSPACE_ID,
      candidateId: 'c1',
      turnId: 't1',
    });

    const flags = candidate.candidateFlags as { laneTurns: unknown[] };

    expect(flags.laneTurns[0]).toMatchObject({ turnId: 't1', state: 'sent' });
  });

  it('should keep the failure reason on a turn that never went out', async () => {
    const { service, candidate } = build({
      candidateFlags: { laneTurns: [turn()] },
    });

    await service.markLaneTurnFailed({
      workspaceId: WORKSPACE_ID,
      candidateId: 'c1',
      turnId: 't1',
      error: 'stopped',
    });

    const flags = candidate.candidateFlags as {
      laneTurns: Array<{ state: string; error?: string }>;
    };

    expect(flags.laneTurns[0]).toMatchObject({
      state: 'failed',
      error: 'stopped',
    });
  });

  it('should report a turn stuck in queued past the processing window as failed', async () => {
    const { service } = build({
      candidateFlags: {
        laneTurns: [
          turn({
            requestedAt: new Date(Date.now() - 60 * 60 * 1000).toISOString(),
          }),
        ],
      },
    });

    const status = await service.getLaneTurnStatus({
      workspaceId: WORKSPACE_ID,
      candidateId: 'c1',
      turnId: 't1',
    });

    expect(status?.state).toBe('failed');
    expect(status?.error).toContain('never picked this turn up');
  });

  it('should leave a recently queued turn alone', async () => {
    const { service } = build({ candidateFlags: { laneTurns: [turn()] } });

    const status = await service.getLaneTurnStatus({
      workspaceId: WORKSPACE_ID,
      candidateId: 'c1',
      turnId: 't1',
    });

    expect(status?.state).toBe('queued');
  });

  it('should keep only the last five turns', async () => {
    const { service, candidate } = build({
      candidateFlags: {
        laneTurns: Array.from({ length: 5 }, (_, index) =>
          turn({ turnId: `old-${index}` }),
        ),
      },
    });

    await service.markLaneTurnSent({
      workspaceId: WORKSPACE_ID,
      candidateId: 'c1',
      turnId: 'old-0',
    });

    const flags = candidate.candidateFlags as { laneTurns: unknown[] };

    expect(flags.laneTurns).toHaveLength(5);
  });
});

describe('resolveRunningStage', () => {
  it('should report the stage that was started and not completed', () => {
    expect(
      resolveRunningStage({
        startChat: true,
        startChatCompleted: true,
        startMeetingSchedulingChat: true,
        lastEngagementChatControl: 'startChat',
      }),
    ).toBe('startMeetingSchedulingChat');
  });

  it('should not trust a stale lastEngagementChatControl', () => {
    expect(
      resolveRunningStage({
        startChat: true,
        lastEngagementChatControl: 'startChat',
      }),
    ).toBe('startChat');
  });

  it('should report the retired video stage as startChat', () => {
    expect(
      resolveRunningStage({
        startVideoInterviewChat: true,
        startVideoInterviewChatCompleted: false,
      }),
    ).toBe('startChat');
  });
});

describe('bookInterviewSlot without a round', () => {
  it('should refuse rather than book a zero-length slot', async () => {
    const { service } = build({ candidateFlags: {} });

    const result = await service.bookInterviewSlot({
      workspaceId: WORKSPACE_ID,
      candidateId: 'c1',
      start: '2026-12-15T11:00:00+05:30',
    });

    expect(result.booked).toBe(false);
    expect(result).toMatchObject({ freeSlots: [] });
  });
});

describe('startStage slot guard', () => {
  it('should refuse a scheduling stage with no slots', async () => {
    const { service } = build({ candidateFlags: {} });

    await expect(
      service.startStage({
        workspaceId: WORKSPACE_ID,
        projectId: 'p1',
        candidateIds: ['c1'],
        stage: 'startMeetingSchedulingChat',
      }),
    ).rejects.toThrow('at least one interview slot');
  });
});

describe('CandidateLaneService wake dedupe', () => {
  const at = new Date(Date.now() + 60 * 60 * 1000);

  it('should queue one delayed job when the same wake-up is scheduled twice', async () => {
    const { service, cache, messageQueueService } = build();

    cache.setIfAbsent.mockResolvedValueOnce(true).mockResolvedValueOnce(false);

    await service.scheduleWakeUp({
      workspaceId: WORKSPACE_ID,
      candidateId: 'c1',
      kind: 'chat_follow_up',
      at,
    });
    await service.scheduleWakeUp({
      workspaceId: WORKSPACE_ID,
      candidateId: 'c1',
      kind: 'chat_follow_up',
      at,
    });

    expect(messageQueueService.add).toHaveBeenCalledTimes(1);
  });

  it('should release the claim when queueing fails so a retry can schedule', async () => {
    const { service, cache, messageQueueService } = build();

    messageQueueService.add.mockRejectedValueOnce(new Error('redis down'));

    await expect(
      service.scheduleWakeUp({
        workspaceId: WORKSPACE_ID,
        candidateId: 'c1',
        kind: 'chat_follow_up',
        at,
      }),
    ).rejects.toThrow('redis down');

    expect(cache.del).toHaveBeenCalledTimes(1);
  });

  it('should skip a duplicate wake job that already ran', async () => {
    const { service, cache } = build({
      candidateFlags: {
        wakeUps: [
          {
            kind: 'chat_follow_up',
            at: at.toISOString(),
            scheduledAt: new Date().toISOString(),
            stage: 'startChat',
            note: null,
          },
        ],
      },
    });

    cache.setIfAbsent.mockResolvedValue(false);

    await service.handleWake({
      workspaceId: WORKSPACE_ID,
      candidateId: 'c1',
      kind: 'chat_follow_up',
      at: at.toISOString(),
    });

    expect(cache.setIfAbsent).toHaveBeenCalledWith(
      `candidate-wake-ran:c1:chat_follow_up:${at.getTime()}`,
      true,
      expect.any(Number),
    );
  });
});

describe('CandidateLaneService setMessagingChannel', () => {
  it('should write the channel on the candidates of the project', async () => {
    const { service, candidate, repository } = build();

    repository.find.mockResolvedValueOnce([candidate]);

    const result = await service.setMessagingChannel({
      workspaceId: WORKSPACE_ID,
      projectId: 'p1',
      candidateIds: ['c1'],
      channel: 'WHATSAPP_OFFICIAL' as never,
    });

    expect(result).toEqual({ updated: ['c1'], skipped: [] });
    expect(candidate.messagingChannel).toBe('WHATSAPP_OFFICIAL');
  });
});

describe('CandidateLaneService setConversationStatus', () => {
  it('should record that the candidate chat set the status', async () => {
    const { service, candidate, repository } = build();

    repository.find.mockResolvedValue([candidate]);

    await service.setConversationStatus({
      workspaceId: WORKSPACE_ID,
      candidateIds: ['c1'],
      status: 'SCREENING_COMPLETE',
      source: 'candidate_chat',
    });

    expect(candidate.candConversationStatus).toBe('SCREENING_COMPLETE');
    expect(candidate.candidateFlags).toMatchObject({
      statusSource: 'candidate_chat',
    });
  });

  it('should stop the chat for good when the candidate opts out', async () => {
    const { service, candidate, repository } = build();

    repository.find.mockResolvedValue([candidate]);

    await service.setConversationStatus({
      workspaceId: WORKSPACE_ID,
      candidateIds: ['c1'],
      status: 'CANDIDATE_OPTED_OUT',
      rejectionReason: 'asked us to stop',
      source: 'candidate_chat',
    });

    expect(candidate.candidateFlags).toMatchObject({ stopChat: true });
  });
});
