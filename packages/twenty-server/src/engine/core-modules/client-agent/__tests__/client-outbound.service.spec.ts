import { In } from 'typeorm';

import { ClientOutboundService } from 'src/engine/core-modules/client-agent/services/client-outbound.service';

const WORKSPACE_ID = '11111111-1111-4111-8111-111111111111';
const PROJECT_ID = '22222222-2222-4222-8222-222222222222';
const CLIENT_CONTACT_ID = '33333333-3333-4333-8333-333333333333';

const buildService = ({
  optedOut = false,
  rateAllowed = true,
  target = { userWorkspaceId: 'uw-1', phoneDigits: '919999999999' } as {
    userWorkspaceId: string;
    phoneDigits: string;
  } | null,
  reply = { text: 'Hello from the client lane', files: [] } as {
    text: string;
    files: unknown[];
  } | null,
  candidateRows = [] as Array<Record<string, unknown>>,
  canViewShortlists = true,
  lastInboundAt = new Date() as Date | null,
  contact = { userId: 'user-1', phone: '+919999999999', callingCode: null } as {
    userId: string | null;
    phone: string;
    callingCode: string | null;
  },
  lead = null as { id: string; phoneE164: string } | null,
} = {}) => {
  const dataSource = {
    query: jest.fn(async (query: string) => {
      if (query.includes('"_clientContact" cc') && query.includes('"userId"')) {
        return target ? [contact] : [];
      }

      if (query.includes('AS role')) {
        return [{ role: 'Plant Head' }];
      }

      if (query.includes('"activeStreamId"')) {
        return [{ activeStreamId: null }];
      }

      if (query.includes('FROM core."agentMessagePart"')) {
        return [
          { type: 'text', textContent: reply?.text ?? '', toolOutput: null },
        ];
      }

      if (query.includes('FROM core."agentMessage"')) {
        return [{ id: 'assistant-1' }];
      }

      return [];
    }),
  };

  const clientAgentRouterService = {
    routeToProject: jest.fn().mockResolvedValue({ threadId: 'thread-1' }),
  };
  const clientPromptService = {
    buildClientChatPrompt: jest.fn().mockResolvedValue('PROMPT'),
  };
  const clientLaneGuardService = {
    isOptedOut: jest.fn().mockResolvedValue(optedOut),
    consumeOutboundSlot: jest.fn().mockResolvedValue(rateAllowed),
    audit: jest.fn(),
  };
  const agentChatStreamingService = {
    streamAgentChat: jest.fn().mockResolvedValue({ queued: false }),
  };
  const aiModelRegistryService = {
    resolveAvailableModelId: jest.fn().mockReturnValue('model-1'),
  };
  const whatsappCloudSenderService = {
    sendText: jest.fn().mockResolvedValue([{ text: 'sent', messageId: 'm-1' }]),
    sendMedia: jest.fn().mockResolvedValue({ messageId: 'm-2' }),
    sendTemplate: jest.fn().mockResolvedValue({ messageId: 'm-3' }),
    getAgentPhoneNumberId: jest.fn().mockReturnValue('agent-number-id'),
  };
  const agentMessageLogService = {
    log: jest.fn().mockResolvedValue('log-1'),
    findLatestForClientContact: jest.fn().mockResolvedValue(null),
  };
  const fileService = { getFileContentById: jest.fn() };
  const clientAccessService = {
    getAccess: jest.fn().mockResolvedValue({
      canViewShortlists,
      canGiveFeedback: true,
      canShareRequirements: true,
      hiddenCompanyNames: [],
    }),
  };
  const userWorkspaceRepository = {
    findOne: jest
      .fn()
      .mockResolvedValue({ id: 'uw-1', whatsappLastInboundAt: lastInboundAt }),
  };
  const workspaceRepository = {
    findOne: jest.fn().mockResolvedValue({ id: WORKSPACE_ID }),
  };

  const whatsappLeadIntakeService = {
    findIntakeLead: jest.fn().mockResolvedValue(lead),
    writeToLead: jest.fn().mockResolvedValue({
      sent: true,
      text: 'Could you share the signed copy?',
    }),
    sendFileToLead: jest.fn(async ({ send }) => {
      await send();

      return { sent: true, text: 'file' };
    }),
  };

  const lockedUpdate = {
    update: jest.fn().mockReturnThis(),
    set: jest.fn().mockReturnThis(),
    where: jest.fn().mockReturnThis(),
    returning: jest.fn().mockReturnThis(),
    execute: jest.fn().mockResolvedValue({ affected: 1 }),
  };
  const repository = {
    find: jest.fn().mockResolvedValue(candidateRows),
    update: jest.fn().mockResolvedValue({ affected: 1 }),
    createQueryBuilder: jest.fn().mockReturnValue(lockedUpdate),
  };
  const globalWorkspaceOrmManager = {
    executeInWorkspaceContext: (callback: () => Promise<unknown>) => callback(),
    getRepository: async () => repository,
    getGlobalWorkspaceDataSource: async () => ({
      transaction: (callback: (manager: unknown) => Promise<unknown>) =>
        callback({ getRepository: () => repository }),
    }),
  };

  const clientReplyService = {
    read: jest.fn().mockResolvedValue({
      messageId: 'assistant-1',
      text: reply?.text ?? '',
      files: reply?.files ?? [],
      textPartIds: ['part-1'],
      toolResults: [],
    }),
    claim: jest.fn().mockResolvedValue(true),
    improve: jest.fn(
      async ({ reply }: { reply: { text: string } }) => reply.text,
    ),
  };

  return {
    clientReplyService,
    whatsappLeadIntakeService,
    agentMessageLogService,
    fileService,
    service: new ClientOutboundService(
      clientAgentRouterService as never,
      clientPromptService as never,
      clientLaneGuardService as never,
      agentChatStreamingService as never,
      aiModelRegistryService as never,
      whatsappCloudSenderService as never,
      agentMessageLogService as never,
      fileService as never,
      userWorkspaceRepository as never,
      workspaceRepository as never,
      dataSource as never,
      clientAccessService as never,
      whatsappLeadIntakeService as never,
      globalWorkspaceOrmManager as never,
      clientReplyService as never,
    ),
    lockedUpdate,
    repository,
    dataSource,
    clientAgentRouterService,
    clientPromptService,
    clientLaneGuardService,
    agentChatStreamingService,
    whatsappCloudSenderService,
  };
};

describe('ClientOutboundService', () => {
  it('refuses to message a client who opted out', async () => {
    const { service, agentChatStreamingService } = buildService({
      optedOut: true,
    });

    const result = await service.messageClient({
      workspaceId: WORKSPACE_ID,
      projectId: PROJECT_ID,
      clientContactId: CLIENT_CONTACT_ID,
      instruction: 'Ask for the JD',
    });

    expect(result).toEqual({
      sent: false,
      shared: 0,
      reason: 'Client has opted out of WhatsApp',
    });
    expect(agentChatStreamingService.streamAgentChat).not.toHaveBeenCalled();
  });

  it('refuses when the outbound rate limit is reached', async () => {
    const { service, agentChatStreamingService } = buildService({
      rateAllowed: false,
    });

    const result = await service.messageClient({
      workspaceId: WORKSPACE_ID,
      projectId: PROJECT_ID,
      clientContactId: CLIENT_CONTACT_ID,
      instruction: 'Ask for the JD',
    });

    expect(result).toEqual({
      sent: false,
      shared: 0,
      reason: 'Client outbound rate limit reached',
    });
    expect(agentChatStreamingService.streamAgentChat).not.toHaveBeenCalled();
  });

  it('refuses when the client contact has no reachable WhatsApp', async () => {
    const { service } = buildService({ target: null });

    const result = await service.messageClient({
      workspaceId: WORKSPACE_ID,
      projectId: PROJECT_ID,
      clientContactId: CLIENT_CONTACT_ID,
      instruction: 'Ask for the JD',
    });

    expect(result).toEqual({
      sent: false,
      shared: 0,
      reason: expect.stringContaining('cannot write to this contact'),
    });
  });

  it('drives the client lane with the rendered prompt and delivers the reply', async () => {
    const { service, agentChatStreamingService, whatsappCloudSenderService } =
      buildService();

    const result = await service.messageClient({
      workspaceId: WORKSPACE_ID,
      projectId: PROJECT_ID,
      clientContactId: CLIENT_CONTACT_ID,
      instruction: 'Ask for the JD',
    });

    expect(result).toMatchObject({ sent: true, threadId: 'thread-1' });
    expect(agentChatStreamingService.streamAgentChat).toHaveBeenCalledWith(
      expect.objectContaining({
        threadId: 'thread-1',
        systemPromptOverride: 'PROMPT',
        browsingContext: expect.objectContaining({
          type: 'whatsapp',
          lane: 'client',
          clientContactId: CLIENT_CONTACT_ID,
          simulation: false,
        }),
      }),
    );
    expect(whatsappCloudSenderService.sendText).toHaveBeenCalledWith(
      '919999999999',
      expect.stringContaining('Hello from the client lane'),
    );
  });

  it.each([
    ['directly', new Date(), 'sendText'],
    ['inside the template', null, 'sendTemplate'],
  ] as const)(
    'should send the checked text %s',
    async (_, lastInboundAt, method) => {
      const { service, clientReplyService, whatsappCloudSenderService } =
        buildService({ lastInboundAt });

      clientReplyService.improve.mockResolvedValue('Checked reply');

      const result = await service.messageClient({
        workspaceId: WORKSPACE_ID,
        projectId: PROJECT_ID,
        clientContactId: CLIENT_CONTACT_ID,
        instruction: 'Ask for the JD',
      });

      expect(clientReplyService.improve).toHaveBeenCalledWith(
        expect.objectContaining({ systemPrompt: 'PROMPT' }),
      );
      expect(
        JSON.stringify(whatsappCloudSenderService[method].mock.calls[0]),
      ).toContain('Checked reply');
      expect(result.sent && result.text).toContain('Checked reply');
    },
  );

  it('shares nothing when the contact may not view shortlists', async () => {
    const { service, dataSource, agentChatStreamingService } = buildService({
      candidateRows: [{ id: 'candidate-1', name: 'Asha', isNewlyShared: true }],
      canViewShortlists: false,
    });

    const result = await service.messageClient({
      workspaceId: WORKSPACE_ID,
      projectId: PROJECT_ID,
      clientContactId: CLIENT_CONTACT_ID,
      instruction: 'Share Asha',
      candidateIds: ['candidate-1'],
    });

    expect(result).toMatchObject({ sent: false, shared: 0 });
    expect(dataSource.query).not.toHaveBeenCalled();
    expect(agentChatStreamingService.streamAgentChat).not.toHaveBeenCalled();
  });

  it('marks candidates as shared and shares the shortlist', async () => {
    const { service, lockedUpdate, clientLaneGuardService } = buildService({
      candidateRows: [{ id: 'candidate-1', name: 'Asha', sharedAt: null }],
    });

    const result = await service.messageClient({
      workspaceId: WORKSPACE_ID,
      projectId: PROJECT_ID,
      clientContactId: CLIENT_CONTACT_ID,
      instruction: 'Share Asha',
      candidateIds: ['candidate-1'],
    });

    expect(result).toMatchObject({ sent: true, shared: 1 });
    expect(lockedUpdate.where).toHaveBeenCalledWith({
      id: In(['candidate-1']),
    });
    // The ORM refuses a SQL expression on a date field
    expect(lockedUpdate.set).toHaveBeenCalledWith(
      expect.objectContaining({ sharedAt: expect.any(Date) }),
    );
    expect(clientLaneGuardService.audit).toHaveBeenCalledWith(
      expect.objectContaining({
        action: 'SHORTLIST_SHARED',
        candidateCount: 1,
      }),
    );
  });

  it('takes the share back when WhatsApp did not accept the message', async () => {
    const { service, repository, whatsappCloudSenderService } = buildService({
      candidateRows: [
        { id: 'candidate-1', name: 'Asha', sharedAt: null },
        { id: 'candidate-2', name: 'Ravi', sharedAt: new Date() },
      ],
    });

    whatsappCloudSenderService.sendText.mockResolvedValue([]);

    const result = await service.messageClient({
      workspaceId: WORKSPACE_ID,
      projectId: PROJECT_ID,
      clientContactId: CLIENT_CONTACT_ID,
      instruction: 'Share Asha and Ravi',
      candidateIds: ['candidate-1', 'candidate-2'],
    });

    expect(result).toMatchObject({ sent: false, shared: 0 });
    // Ravi was shared earlier, so he stays visible
    expect(repository.update).toHaveBeenCalledWith(
      ['candidate-1'],
      expect.objectContaining({ sharedAt: null }),
    );
  });

  it('returns null project state when the project belongs to another client', async () => {
    const { service } = buildService();

    const state = await service.getClientProjectState({
      workspaceId: WORKSPACE_ID,
      projectId: PROJECT_ID,
      clientContactId: CLIENT_CONTACT_ID,
    });

    expect(state).toBeNull();
  });
});

describe('ClientOutboundService for a client without a login', () => {
  const lead = { id: 'lead-1', phoneE164: '+917000000001' };
  const contact = { userId: '', phone: '7000000001', callingCode: '+91' };
  const message = {
    workspaceId: WORKSPACE_ID,
    projectId: PROJECT_ID,
    clientContactId: CLIENT_CONTACT_ID,
    instruction: 'Ask for the signed agreement',
  };

  it('should write through the intake chat that gets their replies', async () => {
    const {
      service,
      whatsappLeadIntakeService,
      agentChatStreamingService,
      whatsappCloudSenderService,
    } = buildService({ contact, lead });

    await expect(service.messageClient(message)).resolves.toEqual({
      sent: true,
      threadId: null,
      text: 'Could you share the signed copy?',
      shared: 0,
    });
    expect(whatsappLeadIntakeService.findIntakeLead).toHaveBeenCalledWith({
      workspaceId: WORKSPACE_ID,
      phoneE164: '+917000000001',
    });
    expect(agentChatStreamingService.streamAgentChat).not.toHaveBeenCalled();
    expect(whatsappCloudSenderService.sendText).not.toHaveBeenCalled();
  });

  it.each([{ optedOut: true }, { rateAllowed: false }])(
    'should respect the client guards: %o',
    async (guard) => {
      const { service, whatsappLeadIntakeService } = buildService({
        contact,
        lead,
        ...guard,
      });

      await expect(service.messageClient(message)).resolves.toMatchObject({
        sent: false,
      });
      expect(whatsappLeadIntakeService.writeToLead).not.toHaveBeenCalled();
    },
  );

  it('should refuse a contact who never wrote to us', async () => {
    const { service } = buildService({ contact, lead: null });

    await expect(service.messageClient(message)).resolves.toMatchObject({
      sent: false,
      reason: expect.stringContaining('cannot write to this contact'),
    });
  });

  it('should send a file with the country code, in the intake chat only', async () => {
    const {
      service,
      fileService,
      whatsappCloudSenderService,
      agentMessageLogService,
    } = buildService({ contact, lead });

    fileService.getFileContentById.mockResolvedValue({
      buffer: Buffer.from('cv'),
      mimeType: 'application/pdf',
    });

    await expect(
      service.sendClientFile({ ...message, fileId: 'file-1' }),
    ).resolves.toMatchObject({ sent: true });
    expect(whatsappCloudSenderService.sendMedia).toHaveBeenCalledWith(
      expect.objectContaining({ to: '917000000001' }),
    );
    expect(agentMessageLogService.log).not.toHaveBeenCalled();
  });

  it('should add the country code for a client with a login too', async () => {
    const { service, whatsappCloudSenderService } = buildService({
      contact: { ...contact, userId: 'user-1' },
    });

    await service.messageClient(message);
    expect(whatsappCloudSenderService.sendText).toHaveBeenCalledWith(
      '917000000001',
      expect.any(String),
    );
  });
});

describe('ClientOutboundService after 24 hours of silence', () => {
  const lastInboundAt = new Date(Date.now() - 25 * 60 * 60 * 1000);
  const message = {
    workspaceId: WORKSPACE_ID,
    projectId: PROJECT_ID,
    clientContactId: CLIENT_CONTACT_ID,
    instruction: 'Chase feedback on the CVs',
  };

  it('should send the reply inside the approved template and log what was read', async () => {
    const {
      service,
      whatsappCloudSenderService,
      agentMessageLogService,
      clientPromptService,
    } = buildService({
      lastInboundAt,
      reply: { text: 'What did you think of the two CVs?', files: [] },
    });

    await expect(service.messageClient(message)).resolves.toMatchObject({
      sent: true,
      text: expect.stringContaining('What did you think of the two CVs?'),
    });
    expect(whatsappCloudSenderService.sendText).not.toHaveBeenCalled();
    expect(whatsappCloudSenderService.sendTemplate).toHaveBeenCalledWith(
      expect.objectContaining({
        templateName: 'client_hiring_request_update',
        parameters: [
          'there',
          'Plant Head',
          'What did you think of the two CVs?',
        ],
      }),
    );
    expect(clientPromptService.buildClientChatPrompt).toHaveBeenCalledWith(
      expect.objectContaining({
        instruction: expect.stringContaining('fixed template'),
      }),
    );
    expect(agentMessageLogService.log).toHaveBeenCalledWith(
      expect.objectContaining({
        text: expect.stringContaining('open hiring request'),
      }),
    );
  });

  it('should say so when the template was not accepted', async () => {
    const { service, whatsappCloudSenderService } = buildService({
      lastInboundAt: null,
    });

    whatsappCloudSenderService.sendTemplate.mockResolvedValue(null);

    await expect(service.messageClient(message)).resolves.toMatchObject({
      sent: false,
      reason: expect.stringContaining('24 hours'),
    });
  });

  it('should not send a file that would never arrive', async () => {
    const { service, fileService, whatsappCloudSenderService } = buildService({
      lastInboundAt,
    });

    fileService.getFileContentById.mockResolvedValue({
      buffer: Buffer.from('cv'),
      mimeType: 'application/pdf',
    });

    await expect(
      service.sendClientFile({ ...message, fileId: 'file-1' }),
    ).resolves.toMatchObject({ sent: false });
    expect(whatsappCloudSenderService.sendMedia).not.toHaveBeenCalled();
  });
});
