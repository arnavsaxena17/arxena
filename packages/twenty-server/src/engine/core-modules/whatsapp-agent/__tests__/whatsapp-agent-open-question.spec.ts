import { WhatsappAgentService } from 'src/engine/core-modules/whatsapp-agent/whatsapp-agent.service';

describe('WhatsappAgentService with a question open', () => {
  const ids = {
    threadId: 'thread',
    workspaceId: 'workspace',
    userWorkspaceId: 'user-workspace',
  };

  const build = ({ hasQueued }: { hasQueued: boolean }) => {
    const agentChatService = {
      hasQueuedMessages: jest.fn().mockResolvedValue(hasQueued),
      skipPendingToolCall: jest.fn().mockResolvedValue(undefined),
    };
    const agentChatStreamingService = { flushNextQueuedMessage: jest.fn() };
    const service = Object.create(WhatsappAgentService.prototype);

    Object.assign(service, {
      agentChatService,
      agentChatStreamingService,
      dataSource: {
        query: jest.fn(async (sql: string) => {
          if (sql.includes('"pendingToolCallId"')) {
            return [{ pendingToolCallId: 'call' }];
          }

          return sql.includes('"createdAt"')
            ? [{ createdAt: new Date(Date.now() - 60_000) }]
            : [
                {
                  toolOutput: {
                    result: { question: { question: 'Start?', options: [] } },
                  },
                },
              ];
        }),
      },
    });

    return { service, agentChatService, agentChatStreamingService };
  };

  it('should run a message that was queued before the question was seen', async () => {
    const { service, agentChatService, agentChatStreamingService } = build({
      hasQueued: true,
    });

    const run = service.runQueuedBehindQuestion(ids);

    await jest.advanceTimersByTimeAsync(0);
    await run;

    expect(agentChatService.skipPendingToolCall).toHaveBeenCalledWith(
      expect.objectContaining({
        toolCallId: 'call',
        message: expect.stringContaining('Not answered yet'),
      }),
    );
    expect(
      agentChatStreamingService.flushNextQueuedMessage,
    ).toHaveBeenCalledTimes(1);
  });

  it('should leave the question open when nothing is waiting', async () => {
    const { service, agentChatService } = build({ hasQueued: false });

    await service.runQueuedBehindQuestion(ids);

    expect(agentChatService.skipPendingToolCall).not.toHaveBeenCalled();
  });
});
