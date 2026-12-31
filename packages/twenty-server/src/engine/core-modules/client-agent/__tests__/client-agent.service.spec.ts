import { ClientAgentService } from 'src/engine/core-modules/client-agent/client-agent.service';

const WORKSPACE_ID = '11111111-1111-4111-8111-111111111111';

const reply = {
  messageId: 'assistant-1',
  text: 'Draft reply',
  files: [],
  textPartIds: ['part-1'],
  toolResults: [],
};

const buildService = ({
  optedOut = false,
  hasLogin = true,
  isIntakeLead = false,
  queued = true,
  isClaimed = true,
  pendingQuestion = null as { question: string; options: object[] } | null,
  clientContact = {
    id: 'client-1',
    personId: 'person-1',
    companyId: null,
    workspaceMemberId: null,
    userId: 'user-1',
  } as Record<string, unknown> | null,
} = {}) => {
  const userWorkspaceRepository = {
    findOne: jest.fn().mockResolvedValue(
      hasLogin
        ? {
            id: 'uw-1',
            workspaceId: WORKSPACE_ID,
            whatsappStatus: 'ACTIVE',
          }
        : null,
    ),
    update: jest.fn().mockResolvedValue(undefined),
  };
  const workspaceRepository = {
    findOne: jest.fn().mockResolvedValue({ id: WORKSPACE_ID }),
  };
  const agentMessageLogService = {
    findClientContactByPhone: jest.fn().mockResolvedValue(clientContact),
    existsByExternalMessageId: jest.fn().mockResolvedValue(false),
    log: jest.fn().mockResolvedValue('log-1'),
  };
  const clientLaneGuardService = {
    isOptedOut: jest.fn().mockResolvedValue(optedOut),
    optOut: jest.fn().mockResolvedValue(undefined),
    audit: jest.fn(),
  };
  const whatsappCloudSenderService = {
    sendText: jest.fn().mockResolvedValue([{ text: 'sent', messageId: 'm-1' }]),
    sendMedia: jest.fn(),
    markAsRead: jest.fn().mockResolvedValue(undefined),
  };
  const clientAgentRouterService = {
    route: jest.fn().mockResolvedValue({
      threadId: 'thread-1',
      project: null,
      routedBy: 'desk',
    }),
  };

  const aiModelRegistryService = {
    resolveAvailableModelId: jest.fn().mockReturnValue('model-1'),
  };
  const aiBillingService = {
    assertHasAvailableCreditsOrThrow: jest.fn().mockResolvedValue(undefined),
  };
  const agentChatStreamingService = {
    streamAgentChat: jest.fn().mockResolvedValue({ queued }),
  };

  const whatsappLeadIntakeService = {
    isIntakeLead: jest.fn().mockResolvedValue(isIntakeLead),
    handleUnknownNumber: jest.fn().mockResolvedValue(undefined),
  };

  // The question is asked during the turn, not before it
  let isStreamed = false;
  const query = jest.fn(async (sql: string) => {
    if (sql.includes('"pendingToolCallId"')) {
      return isStreamed && pendingQuestion
        ? [{ pendingToolCallId: 'call-1' }]
        : [];
    }

    if (sql.includes('FROM core."agentMessagePart"')) {
      return [{ toolOutput: { result: { question: pendingQuestion } } }];
    }

    if (sql.includes('FROM core."agentMessage"')) {
      return [{ id: 'assistant-1' }];
    }

    return [];
  });

  agentChatStreamingService.streamAgentChat.mockImplementation(async () => {
    isStreamed = true;

    return { queued };
  });

  const clientReplyService = {
    read: jest.fn().mockResolvedValue(reply),
    claim: jest.fn().mockResolvedValue(isClaimed),
    improve: jest.fn().mockResolvedValue('Checked reply'),
  };

  const service = new ClientAgentService(
    agentChatStreamingService as never,
    {} as never,
    aiModelRegistryService as never,
    aiBillingService as never,
    whatsappCloudSenderService as never,
    {} as never,
    agentMessageLogService as never,
    clientAgentRouterService as never,
    clientLaneGuardService as never,
    userWorkspaceRepository as never,
    workspaceRepository as never,
    { query } as never,
    {} as never,
    clientReplyService as never,
    undefined,
    whatsappLeadIntakeService as never,
  );

  return {
    service,
    clientReplyService,
    whatsappLeadIntakeService,
    agentMessageLogService,
    clientLaneGuardService,
    whatsappCloudSenderService,
    clientAgentRouterService,
  };
};

const message = (body: string) => ({
  id: 'wamid-1',
  from: '919999999999',
  type: 'text',
  text: { body },
});

describe('ClientAgentService opt-out', () => {
  it('records the opt-out and confirms without running an agent turn', async () => {
    const {
      service,
      clientLaneGuardService,
      whatsappCloudSenderService,
      clientAgentRouterService,
    } = buildService();

    await service.handleInbound({
      message: message('STOP'),
      phoneE164: '+919999999999',
      fromPhone: '919999999999',
    });

    expect(clientLaneGuardService.optOut).toHaveBeenCalledWith({
      workspaceId: WORKSPACE_ID,
      clientContactId: 'client-1',
    });
    expect(whatsappCloudSenderService.sendText).toHaveBeenCalledWith(
      '919999999999',
      expect.stringContaining("won't message you again"),
    );
    expect(clientAgentRouterService.route).not.toHaveBeenCalled();
  });

  it('logs but does not reply when the client is already opted out', async () => {
    const {
      service,
      agentMessageLogService,
      whatsappCloudSenderService,
      clientAgentRouterService,
    } = buildService({ optedOut: true });

    await service.handleInbound({
      message: message('Any update?'),
      phoneE164: '+919999999999',
      fromPhone: '919999999999',
    });

    expect(agentMessageLogService.log).toHaveBeenCalledWith(
      expect.objectContaining({
        direction: 'in',
        lane: 'client',
        clientContactId: 'client-1',
      }),
    );
    expect(whatsappCloudSenderService.sendText).not.toHaveBeenCalled();
    expect(clientAgentRouterService.route).not.toHaveBeenCalled();
  });

  it('audits a normal inbound message', async () => {
    const { service, clientLaneGuardService } = buildService();

    await service.handleInbound({
      message: message('We need a plant head'),
      phoneE164: '+919999999999',
      fromPhone: '919999999999',
    });

    expect(clientLaneGuardService.audit).toHaveBeenCalledWith(
      expect.objectContaining({
        action: 'INBOUND',
        clientContactId: 'client-1',
      }),
    );
  });
});

describe('ClientAgentService without a login', () => {
  const inbound = {
    message: message('Budget is 40 LPA'),
    phoneE164: '+919999999999',
    fromPhone: '919999999999',
  };

  it('should pass the message to intake when the client came in over WhatsApp', async () => {
    const { service, whatsappLeadIntakeService, whatsappCloudSenderService } =
      buildService({ hasLogin: false, isIntakeLead: true });

    await service.handleInbound(inbound);

    expect(whatsappLeadIntakeService.handleUnknownNumber).toHaveBeenCalledWith(
      inbound,
    );
    expect(whatsappCloudSenderService.sendText).not.toHaveBeenCalled();
  });

  it('should still say the number is not set up when a recruiter added the contact', async () => {
    const { service, whatsappLeadIntakeService, whatsappCloudSenderService } =
      buildService({ hasLogin: false });

    await service.handleInbound(inbound);

    expect(
      whatsappLeadIntakeService.handleUnknownNumber,
    ).not.toHaveBeenCalled();
    expect(whatsappCloudSenderService.sendText).toHaveBeenCalledTimes(1);
  });
});

describe('ClientAgentService replies', () => {
  const inbound = {
    message: message('Any update?'),
    phoneE164: '+919999999999',
    fromPhone: '919999999999',
  };

  it('should send the checked text instead of the draft', async () => {
    const { service, whatsappCloudSenderService } = buildService({
      queued: false,
    });

    await service.handleInbound(inbound);

    expect(whatsappCloudSenderService.sendText).toHaveBeenCalledTimes(1);
    expect(whatsappCloudSenderService.sendText).toHaveBeenCalledWith(
      '919999999999',
      'Checked reply',
    );
  });

  it('should mark the message as read only once the reply is sent', async () => {
    const { service, whatsappCloudSenderService } = buildService({
      queued: false,
    });

    await service.handleInbound(inbound);

    expect(whatsappCloudSenderService.markAsRead).toHaveBeenCalledWith(
      'wamid-1',
    );
    expect(
      whatsappCloudSenderService.sendText.mock.invocationCallOrder[0],
    ).toBeLessThan(
      whatsappCloudSenderService.markAsRead.mock.invocationCallOrder[0],
    );
  });

  it('should not mark the message as read when the send fails', async () => {
    const { service, whatsappCloudSenderService } = buildService({
      queued: false,
    });
    whatsappCloudSenderService.sendText.mockResolvedValue([]);

    await service.handleInbound(inbound);

    expect(whatsappCloudSenderService.markAsRead).not.toHaveBeenCalled();
  });

  it('should send nothing when another waiting message already sent the reply', async () => {
    const { service, whatsappCloudSenderService, clientReplyService } =
      buildService({ queued: false, isClaimed: false });

    await service.handleInbound(inbound);

    expect(clientReplyService.improve).not.toHaveBeenCalled();
    expect(whatsappCloudSenderService.sendText).not.toHaveBeenCalled();
  });

  it('should keep the question and its numbered options as the agent asked them', async () => {
    const { service, whatsappCloudSenderService } = buildService({
      queued: false,
      pendingQuestion: {
        question: 'Which day works?',
        options: [{ label: 'Monday' }, { label: 'Tuesday' }],
      },
    });

    await service.handleInbound(inbound);

    const sent = whatsappCloudSenderService.sendText.mock.calls[0][1];

    expect(sent).toMatch(/^Checked reply\n\nWhich day works\?/);
    expect(sent).toContain('2) Tuesday');
  });
});
