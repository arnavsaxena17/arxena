import { CandidateLaneService } from 'src/engine/core-modules/recruiter-agent/services/candidate-lane.service';

const WORKSPACE_ID = '20202020-1c25-4d02-bf25-6aeccf7ea419';

const build = ({
  candidateFlags = {} as Record<string, unknown>,
  status = 'TALKING',
} = {}) => {
  const candidate: Record<string, unknown> = {
    id: 'c1',
    name: 'Asha Rao',
    projectId: 'p1',
    candConversationStatus: status,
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
  const createInterimChatQueue = jest.fn().mockResolvedValue(undefined);

  const service = new CandidateLaneService(
    messageQueueService as never,
    {
      executeInWorkspaceContext: async (callback: () => Promise<unknown>) =>
        callback(),
      getRepository: async () => repository,
    } as never,
    { getToken: jest.fn().mockResolvedValue('token') } as never,
    {} as never,
    {} as never,
    { publish: jest.fn().mockResolvedValue(undefined) } as never,
    { createInterimChatQueue } as never,
    {} as never,
    cache as never,
    {} as never,
  );

  return {
    service,
    candidate,
    cache,
    messageQueueService,
    repository,
    createInterimChatQueue,
  };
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

describe('startChat slot guard', () => {
  it('should refuse an empty list of slots', async () => {
    const { service } = build({ candidateFlags: {} });

    await expect(
      service.startChat({
        workspaceId: WORKSPACE_ID,
        projectId: 'p1',
        candidateIds: ['c1'],
        goal: 'book the client interview',
        interviewSlots: [],
      }),
    ).rejects.toThrow('at least one interview slot');
  });
});

describe('interview times', () => {
  const sent = { workspaceId: WORKSPACE_ID, candidateId: 'c1', turnId: 't1' };

  it('should move the status only once the message with the times is out', async () => {
    const { service, candidate } = build({
      candidateFlags: { laneTurns: [turn({ sharesSlots: true })] },
    });

    await service.markLaneTurnFailed({ ...sent, error: 'blocked' });
    expect(candidate.candConversationStatus).toBe('TALKING');

    await service.markLaneTurnSent(sent);
    expect(candidate.candConversationStatus).toBe('INTERVIEW');
  });

  it('should leave the status alone for a message without times', async () => {
    const { service, candidate } = build({
      candidateFlags: { laneTurns: [turn()] },
    });

    await service.markLaneTurnSent(sent);
    expect(candidate.candConversationStatus).toBe('TALKING');
  });
});

describe('messageCandidateChat', () => {
  const target = { workspaceId: WORKSPACE_ID, candidateId: 'c1' };

  it('should refuse a stopped chat unless told to restart it', async () => {
    const { service, candidate } = build({
      candidateFlags: { stopChat: true },
    });

    await expect(
      service.messageCandidateChat({ ...target, instruction: 'Say hello' }),
    ).rejects.toThrow('stopped');
    expect(candidate.candidateFlags).toMatchObject({ stopChat: true });
  });

  it.each(['CANDIDATE_OPTED_OUT', 'WRONG_CONTACT'])(
    'should never message %s, even when asked to resume',
    async (status) => {
      const { service, candidate, createInterimChatQueue } = build({
        status,
        candidateFlags: { stopChat: true },
      });

      await expect(
        service.messageCandidateChat({
          ...target,
          instruction: 'Ask again',
          resumeStoppedChat: true,
        }),
      ).rejects.toThrow('nothing can be sent');
      expect(createInterimChatQueue).not.toHaveBeenCalled();
      expect(candidate.candConversationStatus).toBe(status);
    },
  );

  it('should not let the agent lift an opt-out by changing the status', async () => {
    const { service, candidate, repository } = build({
      status: 'CANDIDATE_OPTED_OUT',
      candidateFlags: { stopChat: true },
    });

    Object.assign(repository, { find: jest.fn(async () => [candidate]) });

    const result = await service.setConversationStatus({
      workspaceId: WORKSPACE_ID,
      candidateIds: ['c1'],
      status: 'TALKING',
    });

    expect(result).toMatchObject({ updated: [], skipped: [] });
    expect(result.optedOut).toHaveLength(1);
    expect(candidate.candConversationStatus).toBe('CANDIDATE_OPTED_OUT');
  });

  it('should answer the open question and put the status back', async () => {
    const { service, candidate, createInterimChatQueue } = build({
      status: 'NEEDS_RECRUITER',
      candidateFlags: {
        awaitingHuman: {
          state: 'awaiting_human',
          question: 'Is relocation paid?',
          askedAt: new Date().toISOString(),
          previousConversationStatus: 'CANDIDATE_IS_KEEN_TO_CHAT',
        },
      },
    });

    await service.messageCandidateChat({
      ...target,
      instruction: 'Yes, in full',
      answersOpenQuestion: true,
    });

    expect(candidate.candConversationStatus).toBe('TALKING');
    expect(createInterimChatQueue.mock.calls[0][0]).toContain(
      'Is relocation paid?',
    );
    expect(createInterimChatQueue.mock.calls[0][0]).toContain('Yes, in full');
  });

  it('should leave the question open when the message is about something else', async () => {
    const { service, candidate } = build({
      status: 'NEEDS_RECRUITER',
      candidateFlags: {
        awaitingHuman: {
          state: 'awaiting_human',
          question: 'Is relocation paid?',
          askedAt: new Date().toISOString(),
        },
      },
    });

    await service.messageCandidateChat({
      ...target,
      instruction: 'Ask for CV',
    });

    expect(candidate.candConversationStatus).toBe('NEEDS_RECRUITER');
    expect(candidate.candidateFlags).toMatchObject({
      awaitingHuman: { question: 'Is relocation paid?' },
    });
  });
});

describe('follow-ups', () => {
  const target = { workspaceId: WORKSPACE_ID, candidateId: 'c1' };
  const inHours = (hours: number) => new Date(Date.now() + hours * 3_600_000);
  const pendingOf = (candidate: Record<string, unknown>) =>
    (candidate.candidateFlags as { wakeUps?: Array<{ note: string }> })
      .wakeUps ?? [];

  it('should keep several and close the one that is named', async () => {
    const { service, candidate } = build();
    const first = inHours(1);
    const kind = 'chat_follow_up' as const;

    await service.scheduleWakeUp({ ...target, kind, at: first, note: 'a' });
    await service.scheduleWakeUp({
      ...target,
      kind,
      at: inHours(2),
      note: 'b',
    });
    expect(pendingOf(candidate)).toHaveLength(2);

    await expect(
      service.changeWakeUp({
        ...target,
        reminderId: `${kind}:${first.getTime()}`,
      }),
    ).resolves.toBe(true);
    expect(pendingOf(candidate).map(({ note }) => note)).toEqual(['b']);
  });

  it('should replace the interview reminders when the interview moves', async () => {
    const { service, candidate } = build();

    for (const days of [5, 9]) {
      await service.scheduleInterviewReminders({
        ...target,
        startDateTime: inHours(days * 24).toISOString(),
        timeZone: 'Asia/Kolkata',
      });
    }

    expect(pendingOf(candidate)).toHaveLength(2);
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
      status: 'NEEDS_RECRUITER',
      source: 'candidate_chat',
    });

    expect(candidate.candConversationStatus).toBe('NEEDS_RECRUITER');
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
