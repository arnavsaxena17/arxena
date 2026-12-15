import { WhatsappAgentService } from 'src/engine/core-modules/whatsapp-agent/whatsapp-agent.service';

// A turn that outlives the handler's hold window used to be answered with
// "That took longer than I can hold the chat open", which threw the work away.
// These tests pin that the turn is handed to the delivery job instead, so the
// reply still reaches the recruiter when it lands.
describe('WhatsappAgentService.handOffToDeliveryJob', () => {
  const threadId = 'thread-id';
  const workspaceId = 'workspace-id';
  const userWorkspaceId = 'user-workspace-id';

  type HandOff = (args: {
    deliveryTarget: Record<string, unknown>;
    userWorkspaceId: string;
    since: Date;
  }) => Promise<void>;

  const buildService = () => {
    const messageQueueService = { add: jest.fn().mockResolvedValue(undefined) };
    const service = new WhatsappAgentService(
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      messageQueueService as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
    ) as never as {
      handOffToDeliveryJob: HandOff;
      deliverReply: jest.Mock;
    };

    service.deliverReply = jest.fn().mockResolvedValue(undefined);

    return { service, messageQueueService };
  };

  const deliveryTarget = {
    to: '919999999999',
    workspace: { id: workspaceId },
    recruiterId: 'recruiter-id',
    project: null,
    threadId,
    replyToMessageId: 'wamid-1',
    routedBy: 'desk' as const,
  };

  it('acknowledges the recruiter and queues the delivery job', async () => {
    const { service, messageQueueService } = buildService();
    const since = new Date('2026-12-13T10:00:00.000Z');

    await service.handOffToDeliveryJob({
      deliveryTarget,
      userWorkspaceId,
      since,
    });

    expect(service.deliverReply).toHaveBeenCalledWith(
      expect.objectContaining({
        threadId,
        isPlainText: true,
        text: expect.stringContaining('Still working on this'),
      }),
    );

    expect(messageQueueService.add).toHaveBeenCalledWith(
      'DeliverWhatsappTurnJob',
      expect.objectContaining({
        workspaceId,
        userWorkspaceId,
        threadId,
        since: since.toISOString(),
        routedBy: 'desk',
      }),
      expect.objectContaining({ id: expect.stringContaining(threadId) }),
    );
  });

  it('does nothing when the turn has no thread to deliver to', async () => {
    const { service, messageQueueService } = buildService();

    await service.handOffToDeliveryJob({
      deliveryTarget: { ...deliveryTarget, threadId: null },
      userWorkspaceId,
      since: new Date(),
    });

    expect(service.deliverReply).not.toHaveBeenCalled();
    expect(messageQueueService.add).not.toHaveBeenCalled();
  });
});
