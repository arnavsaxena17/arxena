import { AgentMessageRole } from 'src/engine/metadata-modules/ai/ai-agent-execution/entities/agent-message.entity';
import { AgentChatStreamingService } from 'src/engine/metadata-modules/ai/ai-chat/services/agent-chat-streaming.service';

const user = {
  id: 'user-message',
  turnId: 'turn',
  role: AgentMessageRole.USER,
  status: 'sent',
  parts: [{ type: 'text', textContent: 'Find 20 people', orderIndex: 0 }],
  createdAt: new Date(),
};

const setup = ({ resumes = 0, createdAt = new Date() } = {}) => {
  const queue = { add: jest.fn().mockResolvedValue(undefined) };
  const chat = {
    findLatestSentUserMessage: jest
      .fn()
      .mockResolvedValue({ id: user.id, turnId: 'turn', createdAt }),
    deleteAssistantMessagesForTurn: jest.fn().mockResolvedValue(undefined),
    getMessagesForThread: jest.fn().mockResolvedValue([user]),
    getQueuedMessages: jest.fn().mockResolvedValue([]),
  };
  const heartbeat = {
    markClaimed: jest.fn(),
    clear: jest.fn(),
    resumesOf: jest.fn().mockResolvedValue(resumes),
    countResume: jest.fn(),
    markResumed: jest.fn(),
  };
  const service = new AgentChatStreamingService(
    {
      findOne: jest.fn().mockResolvedValue({
        id: 'thread',
        activeStreamId: null,
        lastStreamError: { code: 'STREAM_INTERRUPTED' },
        lastBrowsingContext: { type: 'whatsapp', simulation: true, phone: '1' },
      }),
      update: jest.fn().mockResolvedValue({ affected: 1 }),
    } as never,
    { find: jest.fn() } as never,
    queue as never,
    chat as never,
    { publish: jest.fn() } as never,
    { signFileByIdUrl: jest.fn() } as never,
    heartbeat as never,
    { incrementCounterBy: jest.fn() } as never,
  );
  const recover = () =>
    service.recoverInterruptedTurn({
      threadId: 'thread',
      userWorkspaceId: 'member',
      workspaceId: 'workspace',
      hasTitle: true,
      deadStreamId: 'dead',
    });

  return { recover, queue, chat, heartbeat };
};

describe('AgentChatStreamingService.recoverInterruptedTurn', () => {
  it('should run the cut off message again and deliver its answer', async () => {
    const { recover, queue, heartbeat } = setup();

    expect(await recover()).toBe('resumed');

    const [[, turn], [, delivery]] = queue.add.mock.calls;

    expect(turn).toMatchObject({
      existingTurnId: 'turn',
      lastUserMessageText: 'Find 20 people',
    });
    expect(turn.messages.at(-1).parts.at(-1).text).toContain(
      'server restarted',
    );
    expect(delivery).toMatchObject({ threadId: 'thread', simulation: true });
    expect(heartbeat.countResume).toHaveBeenCalledWith('turn');
    expect(heartbeat.markResumed).toHaveBeenCalledWith('dead', turn.streamId);
  });

  it.each([
    ['it was already resumed twice', { resumes: 2 }],
    ['the message is hours old', { createdAt: new Date(0) }],
  ])('should move on to the queue when %s', async (_, options) => {
    const { recover, queue, chat } = setup(options);

    expect(await recover()).toBe('next');
    expect(queue.add).not.toHaveBeenCalled();
    expect(chat.getQueuedMessages).toHaveBeenCalled();
  });
});
