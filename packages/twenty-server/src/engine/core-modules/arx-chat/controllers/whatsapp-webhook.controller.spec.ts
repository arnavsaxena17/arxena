import { WhatsappWebhook } from './whatsapp-webhook.controller';

const AGENT_PHONE_NUMBER_ID = '407894769081859';

const buildController = ({
  inboundLane = 'recruiter' as 'candidate' | 'client' | 'recruiter',
  isAgentNumber = true,
  statusBelongsToCandidateLane = false,
  leadIntake = undefined as
    | {
        getLeadTranscript: jest.Mock;
        listUnclassifiedLeads: jest.Mock;
      }
    | undefined,
} = {}) => {
  const whatsappAgentService = {
    isAgentNumber: jest.fn(() => isAgentNumber),
    handleInbound: jest.fn().mockResolvedValue(undefined),
    handleStatuses: jest.fn().mockResolvedValue(undefined),
  };
  const candidateLaneInboundService = {
    resolveLaneForInbound: jest.fn().mockResolvedValue(inboundLane),
    isCandidateLaneMessageId: jest
      .fn()
      .mockResolvedValue(statusBelongsToCandidateLane),
  };
  const whatsappReadReceiptService = {
    markInboundAsRead: jest.fn().mockResolvedValue(true),
    scheduleMarkInboundAsRead: jest.fn().mockResolvedValue(undefined),
  };
  const workflowFormWhatsappDecisionService = {
    handleButtonPayload: jest.fn().mockResolvedValue(false),
    handleFlowResponseJson: jest.fn().mockResolvedValue(false),
  };
  const workspaceQueryService = {
    findWorkspaceIdsByWhatsappIdentifiers: jest.fn().mockResolvedValue([]),
    executeQueryAcrossWorkspaces: jest.fn().mockResolvedValue([]),
  };
  const whatsappCloudSenderService = {
    getAgentPhoneNumberId: jest.fn().mockReturnValue(AGENT_PHONE_NUMBER_ID),
  };

  const webhookQueueService = { add: jest.fn().mockResolvedValue(undefined) };

  const controller = new WhatsappWebhook(
    workspaceQueryService as never,
    {} as never,
    {} as never,
    {} as never,
    workflowFormWhatsappDecisionService as never,
    whatsappAgentService as never,
    whatsappCloudSenderService as never,
    { handleInbound: jest.fn().mockResolvedValue(undefined) } as never,
    whatsappReadReceiptService as never,
    {} as never,
    candidateLaneInboundService as never,
    {} as never,
    {} as never,
    {} as never,
    webhookQueueService as never,
    {} as never,
    {} as never,
    leadIntake as never,
  );

  return {
    controller,
    webhookQueueService,
    whatsappAgentService,
    candidateLaneInboundService,
    whatsappReadReceiptService,
    workspaceQueryService,
    whatsappCloudSenderService,
  };
};

const buildRequest = ({
  from = '918850185934',
  text = 'Yes sure that works',
} = {}) => ({
  body: {
    entry: [
      {
        changes: [
          {
            field: 'messages',
            value: {
              metadata: { phone_number_id: AGENT_PHONE_NUMBER_ID },
              messages: [
                {
                  from,
                  id: 'wamid.TEST.1',
                  type: 'text',
                  text: { body: text },
                },
              ],
            },
          },
        ],
      },
    ],
  },
});

const buildResponse = () => ({
  sendStatus: jest.fn(),
  status: jest.fn().mockReturnThis(),
  json: jest.fn(),
});

describe('WhatsappWebhook agent vs candidate lane routing', () => {
  it('hands an engaged candidate reply to the candidate path, not the Ask-AI lane', async () => {
    const { controller, whatsappAgentService, candidateLaneInboundService } =
      buildController({ inboundLane: 'candidate' });

    await controller.processWebhook(buildRequest().body);

    expect(
      candidateLaneInboundService.resolveLaneForInbound,
    ).toHaveBeenCalledWith({
      phoneNumber: '918850185934',
      phoneNumberId: AGENT_PHONE_NUMBER_ID,
      text: 'Yes sure that works',
    });
    expect(whatsappAgentService.handleInbound).not.toHaveBeenCalled();
  });

  it('keeps a recruiter message on the Ask-AI lane', async () => {
    const { controller, whatsappAgentService } = buildController({
      inboundLane: 'recruiter',
    });

    await controller.processWebhook(
      buildRequest({ text: 'show me candidates for the desk role' }).body,
    );

    expect(whatsappAgentService.handleInbound).toHaveBeenCalled();
  });

  it.each(['candidate', 'client'] as const)(
    'does not mark a %s message as read on arrival',
    async (inboundLane) => {
      const { controller, whatsappReadReceiptService } = buildController({
        inboundLane,
      });

      await controller.processWebhook(buildRequest().body);

      expect(
        whatsappReadReceiptService.markInboundAsRead,
      ).not.toHaveBeenCalled();
      expect(
        whatsappReadReceiptService.scheduleMarkInboundAsRead,
      ).toHaveBeenCalledWith({
        phoneNumberId: AGENT_PHONE_NUMBER_ID,
        messageId: 'wamid.TEST.1',
      });
    },
  );

  it('still marks a recruiter message as read on arrival', async () => {
    const { controller, whatsappReadReceiptService } = buildController();

    await controller.processWebhook(buildRequest().body);

    expect(whatsappReadReceiptService.markInboundAsRead).toHaveBeenCalled();
    expect(
      whatsappReadReceiptService.scheduleMarkInboundAsRead,
    ).not.toHaveBeenCalled();
  });

  it('does not consult the candidate lane for a non-agent number', async () => {
    const { controller, candidateLaneInboundService } = buildController({
      isAgentNumber: false,
    });

    await controller.processWebhook(buildRequest().body);

    expect(
      candidateLaneInboundService.resolveLaneForInbound,
    ).not.toHaveBeenCalled();
  });

  it('routes a candidate-lane delivery status to the candidate path', async () => {
    const { controller, whatsappAgentService, candidateLaneInboundService } =
      buildController({ statusBelongsToCandidateLane: true });

    await controller.processWebhook({
      entry: [
        {
          changes: [
            {
              field: 'messages',
              value: {
                metadata: { phone_number_id: AGENT_PHONE_NUMBER_ID },
                statuses: [
                  {
                    id: 'wamid.CANDIDATE.1',
                    status: 'delivered',
                    recipient_id: '918850185934',
                  },
                ],
              },
            },
          ],
        },
      ],
    });

    expect(
      candidateLaneInboundService.isCandidateLaneMessageId,
    ).toHaveBeenCalledWith({
      externalMessageId: 'wamid.CANDIDATE.1',
      phoneNumberId: AGENT_PHONE_NUMBER_ID,
    });
    expect(whatsappAgentService.handleStatuses).not.toHaveBeenCalled();
  });

  it('keeps an agent-lane delivery status on the Ask-AI lane', async () => {
    const { controller, whatsappAgentService } = buildController({
      statusBelongsToCandidateLane: false,
    });

    await controller.processWebhook({
      entry: [
        {
          changes: [
            {
              field: 'messages',
              value: {
                metadata: { phone_number_id: AGENT_PHONE_NUMBER_ID },
                statuses: [
                  {
                    id: 'wamid.AGENT.1',
                    status: 'delivered',
                    recipient_id: '918850185934',
                  },
                ],
              },
            },
          ],
        },
      ],
    });

    expect(whatsappAgentService.handleStatuses).toHaveBeenCalled();
  });
});

describe('WhatsappWebhook queueing', () => {
  it('queues the message before it acknowledges it', async () => {
    const { controller, webhookQueueService, whatsappAgentService } =
      buildController();
    const response = buildResponse();
    const request = buildRequest();

    webhookQueueService.add.mockImplementation(async () => {
      expect(response.sendStatus).not.toHaveBeenCalled();
    });

    await controller.create(request, response);

    expect(webhookQueueService.add).toHaveBeenCalledWith(
      'WhatsappWebhookProcessor',
      { payload: request.body },
      { retryLimit: 3 },
    );
    expect(response.sendStatus).toHaveBeenCalledWith(200);
    expect(whatsappAgentService.handleInbound).not.toHaveBeenCalled();
  });

  it('asks Meta to send the message again when it cannot be queued', async () => {
    const { controller, webhookQueueService } = buildController();
    const response = buildResponse();

    webhookQueueService.add.mockRejectedValue(new Error('Redis is down'));

    await controller.create(buildRequest(), response);

    expect(response.sendStatus).toHaveBeenCalledTimes(1);
    expect(response.sendStatus).toHaveBeenCalledWith(500);
  });
});

describe('WhatsappWebhook conversation lab endpoints', () => {
  it('accepts an unauthenticated lab inbound and runs it through the webhook', async () => {
    const { controller, whatsappAgentService } = buildController({
      inboundLane: 'recruiter',
    });

    const result = await controller.labInbound({
      fromPhone: '+91 98411 93769',
      message: 'hi',
    });

    expect(result.status).toBe('accepted');
    expect(result.messageId).toMatch(/^lab_in_/);
    expect(whatsappAgentService.handleInbound).toHaveBeenCalled();
  });

  it('rejects a lab inbound without a phone or message', async () => {
    const { controller } = buildController();

    await expect(
      controller.labInbound({ fromPhone: '123', message: 'hi' }),
    ).rejects.toThrow('fromPhone and message (or document) are required');
    await expect(
      controller.labInbound({ fromPhone: '+919800000101', message: '' }),
    ).rejects.toThrow('fromPhone and message (or document) are required');
  });

  it('merges workspace chat messages and the core lead transcript by phone', async () => {
    const leadIntake = {
      getLeadTranscript: jest.fn().mockResolvedValue([
        {
          id: 'lead-m1',
          direction: 'in',
          body: 'hi',
          externalMessageId: 'lab_in_1',
          createdAt: new Date('2026-12-16T10:00:00.000Z'),
        },
      ]),
      listUnclassifiedLeads: jest.fn().mockResolvedValue([]),
    };
    const { controller, workspaceQueryService } = buildController({
      leadIntake,
    });
    workspaceQueryService.executeQueryAcrossWorkspaces.mockResolvedValue([
      {
        workspaceId: 'workspace-1',
        rows: [
          {
            id: 'chat-1',
            message: 'Hello',
            name: 'WhatsApp agent out',
            typeOfMessage: 'agent_out',
            externalMessageId: 'wamid.1',
            phoneFrom: '407894769081859',
            phoneTo: '+919876543210',
            createdAt: new Date('2026-12-16T10:01:00.000Z'),
          },
        ],
      },
    ]);

    const result = await controller.labTranscript({
      query: { phone: '919876543210' },
    });

    expect(leadIntake.getLeadTranscript).toHaveBeenCalledWith('+919876543210');
    expect(result.messages.map((message) => message.id)).toEqual([
      'lead-m1',
      'chat-1',
    ]);
  });

  it('lists unclassified leads from the core table', async () => {
    const leadIntake = {
      getLeadTranscript: jest.fn().mockResolvedValue([]),
      listUnclassifiedLeads: jest.fn().mockResolvedValue([
        {
          id: 'lead-1',
          phoneE164: '+919876543210',
          lane: null,
          stage: 'choose_lane',
          details: null,
          updatedAt: new Date('2026-12-16T10:00:00.000Z'),
        },
      ]),
    };
    const { controller } = buildController({ leadIntake });

    const result = await controller.labLeads();

    expect(result.leads).toHaveLength(1);
    expect(result.leads[0].phoneE164).toBe('+919876543210');
  });
});
