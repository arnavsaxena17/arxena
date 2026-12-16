import { WhatsappWebhook } from './whatsapp-webhook.controller';

const AGENT_PHONE_NUMBER_ID = '407894769081859';

const buildController = ({
  inboundLane = 'recruiter' as 'candidate' | 'recruiter',
  isAgentNumber = true,
  statusBelongsToCandidateLane = false,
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
  };
  const workflowFormWhatsappDecisionService = {
    handleButtonPayload: jest.fn().mockResolvedValue(false),
    handleFlowResponseJson: jest.fn().mockResolvedValue(false),
  };
  const workspaceQueryService = {
    findWorkspaceIdsByWhatsappIdentifiers: jest.fn().mockResolvedValue([]),
  };

  const controller = new WhatsappWebhook(
    workspaceQueryService as never,
    {} as never,
    {} as never,
    {} as never,
    workflowFormWhatsappDecisionService as never,
    whatsappAgentService as never,
    {} as never,
    whatsappReadReceiptService as never,
    {} as never,
    candidateLaneInboundService as never,
    {} as never,
    {} as never,
    {} as never,
  );

  return {
    controller,
    whatsappAgentService,
    candidateLaneInboundService,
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
    const response = buildResponse();

    await controller.create(buildRequest(), response);

    expect(
      candidateLaneInboundService.resolveLaneForInbound,
    ).toHaveBeenCalledWith({
      phoneNumber: '918850185934',
      phoneNumberId: AGENT_PHONE_NUMBER_ID,
      text: 'Yes sure that works',
    });
    expect(whatsappAgentService.handleInbound).not.toHaveBeenCalled();
    expect(response.sendStatus).toHaveBeenCalledWith(200);
  });

  it('keeps a recruiter message on the Ask-AI lane', async () => {
    const { controller, whatsappAgentService } = buildController({
      inboundLane: 'recruiter',
    });
    const response = buildResponse();

    await controller.create(
      buildRequest({ text: 'show me candidates for the desk role' }),
      response,
    );

    expect(whatsappAgentService.handleInbound).toHaveBeenCalled();
    expect(response.sendStatus).toHaveBeenCalledWith(200);
  });

  it('does not consult the candidate lane for a non-agent number', async () => {
    const { controller, candidateLaneInboundService } = buildController({
      isAgentNumber: false,
    });
    const response = buildResponse();

    await controller.create(buildRequest(), response);

    expect(
      candidateLaneInboundService.resolveLaneForInbound,
    ).not.toHaveBeenCalled();
  });

  it('routes a candidate-lane delivery status to the candidate path', async () => {
    const { controller, whatsappAgentService, candidateLaneInboundService } =
      buildController({ statusBelongsToCandidateLane: true });
    const response = buildResponse();

    await controller.create(
      {
        body: {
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
        },
      },
      response,
    );

    expect(
      candidateLaneInboundService.isCandidateLaneMessageId,
    ).toHaveBeenCalledWith({
      externalMessageId: 'wamid.CANDIDATE.1',
      phoneNumberId: AGENT_PHONE_NUMBER_ID,
    });
    expect(whatsappAgentService.handleStatuses).not.toHaveBeenCalled();
    expect(response.sendStatus).toHaveBeenCalledWith(200);
  });

  it('keeps an agent-lane delivery status on the Ask-AI lane', async () => {
    const { controller, whatsappAgentService } = buildController({
      statusBelongsToCandidateLane: false,
    });
    const response = buildResponse();

    await controller.create(
      {
        body: {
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
        },
      },
      response,
    );

    expect(whatsappAgentService.handleStatuses).toHaveBeenCalled();
    expect(response.sendStatus).toHaveBeenCalledWith(200);
  });
});
