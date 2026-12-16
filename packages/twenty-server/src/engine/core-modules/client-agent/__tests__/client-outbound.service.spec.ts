import { ClientOutboundService } from 'src/engine/core-modules/client-agent/services/client-outbound.service';

const WORKSPACE_ID = '11111111-1111-4111-8111-111111111111';
const PROJECT_ID = '22222222-2222-4222-8222-222222222222';
const CLIENT_CONTACT_ID = '33333333-3333-4333-8333-333333333333';

const buildService = ({
  optedOut = false,
  rateAllowed = true,
  target = { userWorkspaceId: 'uw-1', phoneDigits: '919999999999' } as
    | { userWorkspaceId: string; phoneDigits: string }
    | null,
  reply = { text: 'Hello from the client lane', files: [] } as
    | { text: string; files: unknown[] }
    | null,
  candidateRows = [] as Array<Record<string, unknown>>,
  existingCvSent = [] as Array<{ id: string }>,
} = {}) => {
  const dataSource = {
    query: jest.fn(async (query: string) => {
      if (query.includes('"_clientContact" cc') && query.includes('"userId"')) {
        return target
          ? [{ userId: 'user-1', phone: '+919999999999' }]
          : [];
      }

      if (query.includes('"_cvSent"') && query.includes('SELECT id')) {
        return existingCvSent;
      }

      if (query.includes('"_candidate" c')) {
        return candidateRows;
      }

      if (query.includes('"activeStreamId"')) {
        return [{ activeStreamId: null }];
      }

      if (query.includes('FROM core."agentMessagePart"')) {
        return [{ type: 'text', textContent: reply?.text ?? '', toolOutput: null }];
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
    getAgentPhoneNumberId: jest.fn().mockReturnValue('agent-number-id'),
  };
  const agentMessageLogService = {
    log: jest.fn().mockResolvedValue('log-1'),
    findLatestForClientContact: jest.fn().mockResolvedValue(null),
  };
  const fileService = { getFileContentById: jest.fn() };
  const userWorkspaceRepository = {
    findOne: jest.fn().mockResolvedValue({ id: 'uw-1' }),
  };
  const workspaceRepository = {
    findOne: jest.fn().mockResolvedValue({ id: WORKSPACE_ID }),
  };

  return {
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
    ),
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

    const result = await service.startClientChat({
      workspaceId: WORKSPACE_ID,
      projectId: PROJECT_ID,
      clientContactId: CLIENT_CONTACT_ID,
      stage: 'startClientChat',
    });

    expect(result).toEqual({
      sent: false,
      reason: 'Client has opted out of WhatsApp',
    });
    expect(agentChatStreamingService.streamAgentChat).not.toHaveBeenCalled();
  });

  it('refuses when the outbound rate limit is reached', async () => {
    const { service, agentChatStreamingService } = buildService({
      rateAllowed: false,
    });

    const result = await service.startClientChat({
      workspaceId: WORKSPACE_ID,
      projectId: PROJECT_ID,
      clientContactId: CLIENT_CONTACT_ID,
      stage: 'startClientChat',
    });

    expect(result).toEqual({
      sent: false,
      reason: 'Client outbound rate limit reached',
    });
    expect(agentChatStreamingService.streamAgentChat).not.toHaveBeenCalled();
  });

  it('refuses when the client contact has no reachable WhatsApp', async () => {
    const { service } = buildService({ target: null });

    const result = await service.startClientChat({
      workspaceId: WORKSPACE_ID,
      projectId: PROJECT_ID,
      clientContactId: CLIENT_CONTACT_ID,
      stage: 'startClientChat',
    });

    expect(result).toEqual({
      sent: false,
      reason: 'Client contact has no reachable WhatsApp',
    });
  });

  it('drives the client lane with the rendered prompt and delivers the reply', async () => {
    const { service, agentChatStreamingService, whatsappCloudSenderService } =
      buildService();

    const result = await service.startClientChat({
      workspaceId: WORKSPACE_ID,
      projectId: PROJECT_ID,
      clientContactId: CLIENT_CONTACT_ID,
      stage: 'startClientChat',
    });

    expect(result).toMatchObject({ sent: true, threadId: 'thread-1' });
    expect(agentChatStreamingService.streamAgentChat).toHaveBeenCalledWith(
      expect.objectContaining({
        threadId: 'thread-1',
        systemPromptOverride: 'PROMPT',
        browsingContext: {
          type: 'whatsapp',
          lane: 'client',
          clientContactId: CLIENT_CONTACT_ID,
        },
      }),
    );
    expect(whatsappCloudSenderService.sendText).toHaveBeenCalledWith(
      '919999999999',
      expect.stringContaining('Hello from the client lane'),
    );
  });

  it('writes cvSent rows and shares the shortlist', async () => {
    const { service, dataSource, clientLaneGuardService } = buildService({
      candidateRows: [
        {
          name: 'Priya',
          currentJobTitle: 'Plant Head',
          currentCompany: 'Acme',
          yearsOfExperience: '12',
        },
      ],
    });

    const result = await service.shareShortlistToClient({
      workspaceId: WORKSPACE_ID,
      projectId: PROJECT_ID,
      clientContactId: CLIENT_CONTACT_ID,
      candidateIds: ['candidate-1'],
    });

    expect(result).toMatchObject({ sent: true, shared: 1 });
    expect(dataSource.query).toHaveBeenCalledWith(
      expect.stringContaining('INSERT INTO'),
      expect.arrayContaining([
        PROJECT_ID,
        'candidate-1',
        CLIENT_CONTACT_ID,
        'Priya',
      ]),
    );
    expect(clientLaneGuardService.audit).toHaveBeenCalledWith(
      expect.objectContaining({
        action: 'SHORTLIST_SHARED',
        candidateCount: 1,
      }),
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
