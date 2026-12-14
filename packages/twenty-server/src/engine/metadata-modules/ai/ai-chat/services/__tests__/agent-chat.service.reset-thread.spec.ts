import { AgentChatService } from 'src/engine/metadata-modules/ai/ai-chat/services/agent-chat.service';

describe('AgentChatService.resetThread', () => {
  const workspaceId = 'workspace-id';
  const userWorkspaceId = 'user-workspace-id';
  const threadId = 'thread-id';

  const buildService = ({
    thread,
    pendingPart = null,
  }: {
    thread: Record<string, unknown>;
    pendingPart?: Record<string, unknown> | null;
  }) => {
    const threadRepository = {
      findOne: jest.fn().mockResolvedValue(thread),
      update: jest.fn().mockResolvedValue({ affected: 1 }),
      save: jest.fn().mockResolvedValue({ id: 'fresh-thread-id' }),
    };
    const messageRepository = {
      delete: jest.fn().mockResolvedValue({ affected: 2 }),
    };
    const messagePartRepository = {
      findOne: jest.fn().mockResolvedValue(pendingPart),
      update: jest.fn().mockResolvedValue({ affected: 1 }),
    };
    const redis = { publish: jest.fn().mockResolvedValue(1) };

    const service = new AgentChatService(
      threadRepository as never,
      {} as never,
      messageRepository as never,
      messagePartRepository as never,
      {} as never,
      {} as never,
      { broadcast: jest.fn().mockResolvedValue(undefined) } as never,
      { releaseThreadSandbox: jest.fn().mockResolvedValue(undefined) } as never,
      {} as never,
      {} as never,
      { getClient: () => redis } as never,
    );

    jest.spyOn(service, 'getLastMessageAtForThread').mockResolvedValue(null);

    return {
      service,
      threadRepository,
      messageRepository,
      messagePartRepository,
      redis,
    };
  };

  it('archives the old thread and starts a fresh one', async () => {
    const { service, threadRepository, messageRepository } = buildService({
      thread: {
        id: threadId,
        workspaceId,
        userWorkspaceId,
        projectId: 'project-id',
        title: 'CFO',
        activeStreamId: null,
        pendingToolCallId: null,
      },
    });

    const freshThread = await service.resetThread({
      threadId,
      userWorkspaceId,
      workspaceId,
    });

    expect(threadRepository.update).toHaveBeenCalledWith(
      workspaceId,
      { id: threadId, userWorkspaceId, deletedAt: expect.anything() },
      expect.objectContaining({ activeStreamId: null }),
    );
    expect(threadRepository.save).toHaveBeenCalledWith(
      workspaceId,
      expect.objectContaining({
        userWorkspaceId,
        projectId: 'project-id',
        title: 'CFO',
      }),
    );
    expect(freshThread).toEqual({ id: 'fresh-thread-id' });
    expect(messageRepository.delete).toHaveBeenCalledWith(workspaceId, {
      threadId,
      status: 'queued',
    });
  });

  it('cancels a running stream before archiving', async () => {
    const { service, redis } = buildService({
      thread: {
        id: threadId,
        workspaceId,
        userWorkspaceId,
        activeStreamId: 'stream-id',
        pendingToolCallId: null,
      },
    });

    await service.resetThread({ threadId, userWorkspaceId, workspaceId });

    expect(redis.publish).toHaveBeenCalledWith(
      `ai-stream:cancel:${threadId}:stream-id`,
      'cancel',
    );
  });

  it('closes a pending question so the old thread is not left parked', async () => {
    const { service, messagePartRepository } = buildService({
      thread: {
        id: threadId,
        workspaceId,
        userWorkspaceId,
        activeStreamId: null,
        pendingToolCallId: 'tool-call-id',
      },
      pendingPart: {
        id: 'part-id',
        toolName: 'ask_question',
        toolInput: {
          header: 'Project',
          question: 'Which project?',
          options: [{ label: 'CFO' }],
        },
        toolOutput: { result: { status: 'pending' } },
      },
    });

    await service.resetThread({ threadId, userWorkspaceId, workspaceId });

    expect(messagePartRepository.update).toHaveBeenCalledWith(
      workspaceId,
      { id: 'part-id' },
      {
        toolOutput: expect.objectContaining({
          result: expect.objectContaining({ status: 'skipped' }),
        }),
      },
    );
  });
});
