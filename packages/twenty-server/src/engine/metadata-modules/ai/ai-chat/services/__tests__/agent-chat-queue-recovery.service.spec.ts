import { AgentChatQueueRecoveryService } from 'src/engine/metadata-modules/ai/ai-chat/services/agent-chat-queue-recovery.service';

const thread = {
  id: 't',
  workspaceId: 'w',
  userWorkspaceId: 'u',
  activeStreamId: 's',
  title: 'Plant heads',
};

const setup = (interrupted: object | null) => {
  const streaming = {
    reapDeadStream: jest.fn().mockResolvedValue(interrupted),
    recoverInterruptedTurn: jest.fn().mockResolvedValue('resumed'),
  };
  const service = new AgentChatQueueRecoveryService(
    streaming as never,
    { query: jest.fn().mockResolvedValue([thread]) } as never,
  );

  return { service, streaming };
};

describe('AgentChatQueueRecoveryService', () => {
  it('should recover the turn that died with its worker', async () => {
    const { service, streaming } = setup({ code: 'STREAM_INTERRUPTED' });

    expect(await service.sweep()).toBe(1);
    expect(streaming.recoverInterruptedTurn).toHaveBeenCalledWith({
      threadId: 't',
      userWorkspaceId: 'u',
      workspaceId: 'w',
      hasTitle: true,
      deadStreamId: 's',
    });
  });

  it('should leave a running turn alone', async () => {
    const { service, streaming } = setup(null);

    expect(await service.sweep()).toBe(0);
    expect(streaming.recoverInterruptedTurn).not.toHaveBeenCalled();
  });
});
