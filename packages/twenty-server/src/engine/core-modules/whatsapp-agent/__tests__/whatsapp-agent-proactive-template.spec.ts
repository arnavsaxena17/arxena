import { WhatsappAgentService } from 'src/engine/core-modules/whatsapp-agent/whatsapp-agent.service';

// After 24h of recruiter silence WhatsApp rejects free-form text. Proactive
// turns used to be dropped; these tests pin that they fall back to the
// approved recruiter utility template instead.
describe('WhatsappAgentService proactive template fallback', () => {
  const workspaceId = 'workspace-id';
  const userWorkspaceId = 'user-workspace-id';
  const threadId = 'thread-id';

  const buildService = ({
    lastInboundAt,
    sendTemplate,
  }: {
    lastInboundAt: Date | null;
    sendTemplate: jest.Mock;
  }) => {
    const agentMessageLogService = {
      findRecruiterWorkspaceMemberId: jest.fn().mockResolvedValue('rec-1'),
      findRecruiterFirstName: jest.fn().mockResolvedValue('Arnav'),
      log: jest.fn().mockResolvedValue('log-1'),
    };
    const whatsappAgentRouterService = {
      routeToProject: jest.fn().mockResolvedValue({
        threadId,
        project: { id: 'project-1', label: 'Senior Engineer' },
        routedBy: 'agent',
      }),
      findThreadProject: jest.fn().mockResolvedValue(null),
    };
    const whatsappCloudSenderService = {
      sendText: jest.fn().mockResolvedValue([]),
      sendTemplate,
    };
    const userWorkspaceRepository = {
      findOne: jest.fn().mockResolvedValue({
        id: userWorkspaceId,
        workspaceId,
        userId: 'user-1',
        whatsappStatus: 'ACTIVE',
        whatsappPhoneE164: '+918411937769',
        whatsappLastInboundAt: lastInboundAt,
      }),
    };
    const workspaceRepository = {
      findOne: jest.fn().mockResolvedValue({ id: workspaceId }),
    };
    const messageQueueService = {
      add: jest.fn().mockResolvedValue(undefined),
    };

    const service = new WhatsappAgentService(
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      whatsappCloudSenderService as never,
      {} as never,
      agentMessageLogService as never,
      whatsappAgentRouterService as never,
      messageQueueService as never,
      userWorkspaceRepository as never,
      workspaceRepository as never,
      {} as never,
      {} as never,
    ) as never as {
      sendProjectFocus: (args: {
        workspaceId: string;
        userWorkspaceId: string;
        projectId: string;
        handover?: string | null;
      }) => Promise<{ sent: boolean; handedOver: boolean }>;
      deliverReply: jest.Mock;
    };

    service.deliverReply = jest.fn().mockResolvedValue(undefined);

    return {
      service,
      agentMessageLogService,
      whatsappCloudSenderService,
      messageQueueService,
    };
  };

  it('should send the recruiter utility template when the 24h window is closed', async () => {
    const sendTemplate = jest
      .fn()
      .mockResolvedValue({ messageId: 'wamid.template' });
    const { service, agentMessageLogService } = buildService({
      lastInboundAt: new Date(Date.now() - 25 * 60 * 60 * 1000),
      sendTemplate,
    });

    const result = await service.sendProjectFocus({
      workspaceId,
      userWorkspaceId,
      projectId: 'project-1',
    });

    expect(result.sent).toBe(true);
    expect(service.deliverReply).not.toHaveBeenCalled();
    expect(sendTemplate).toHaveBeenCalledWith({
      to: '918411937769',
      templateName: 'arxena_recruiter_update',
      parameters: ['Arnav', 'Now on: Senior Engineer'],
    });
    expect(agentMessageLogService.log).toHaveBeenCalledWith(
      expect.objectContaining({
        direction: 'out',
        externalMessageId: 'wamid.template',
        text: expect.stringContaining('[Template: arxena_recruiter_update]'),
      }),
    );
  });

  it('should keep using free-form text inside the 24h window', async () => {
    const sendTemplate = jest.fn();
    const { service, whatsappCloudSenderService } = buildService({
      lastInboundAt: new Date(),
      sendTemplate,
    });

    const result = await service.sendProjectFocus({
      workspaceId,
      userWorkspaceId,
      projectId: 'project-1',
    });

    expect(result.sent).toBe(true);
    expect(sendTemplate).not.toHaveBeenCalled();
    expect(whatsappCloudSenderService.sendText).toHaveBeenCalledWith(
      '918411937769',
      'Now on: Senior Engineer',
    );
  });

  it('should report not sent when the template send fails', async () => {
    const sendTemplate = jest.fn().mockResolvedValue(null);
    const { service } = buildService({
      lastInboundAt: new Date(Date.now() - 25 * 60 * 60 * 1000),
      sendTemplate,
    });

    const result = await service.sendProjectFocus({
      workspaceId,
      userWorkspaceId,
      projectId: 'project-1',
    });

    expect(result.sent).toBe(false);
  });

  it('should queue the project thread turn when a handover is given', async () => {
    const { service, messageQueueService } = buildService({
      lastInboundAt: new Date(),
      sendTemplate: jest.fn(),
    });

    const result = await service.sendProjectFocus({
      workspaceId,
      userWorkspaceId,
      projectId: 'project-1',
      handover: '  Recruiter wants 5 backend engineers in Pune. ',
    });

    expect(result.handedOver).toBe(true);
    expect(messageQueueService.add).toHaveBeenCalledWith(
      'ProjectHandoverTurnJob',
      expect.objectContaining({
        workspaceId,
        userWorkspaceId,
        threadId,
        handover: 'Recruiter wants 5 backend engineers in Pune.',
      }),
    );
  });

  it('should not hand over when the focus message was not sent', async () => {
    const { service, messageQueueService } = buildService({
      lastInboundAt: new Date(Date.now() - 25 * 60 * 60 * 1000),
      sendTemplate: jest.fn().mockResolvedValue(null),
    });

    const result = await service.sendProjectFocus({
      workspaceId,
      userWorkspaceId,
      projectId: 'project-1',
      handover: 'Recruiter wants 5 backend engineers in Pune.',
    });

    expect(result.handedOver).toBe(false);
    expect(messageQueueService.add).not.toHaveBeenCalled();
  });

  it('should not hand over without a handover', async () => {
    const { service, messageQueueService } = buildService({
      lastInboundAt: new Date(),
      sendTemplate: jest.fn(),
    });

    const result = await service.sendProjectFocus({
      workspaceId,
      userWorkspaceId,
      projectId: 'project-1',
      handover: '   ',
    });

    expect(result.handedOver).toBe(false);
    expect(messageQueueService.add).not.toHaveBeenCalled();
  });
});
