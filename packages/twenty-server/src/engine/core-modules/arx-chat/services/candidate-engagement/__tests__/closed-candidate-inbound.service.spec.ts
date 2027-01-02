import {
  ClosedCandidateInboundService,
  isClosedCandidateRow,
} from 'src/engine/core-modules/arx-chat/services/candidate-engagement/closed-candidate-inbound.service';
import { registerCandidateLane } from 'src/engine/core-modules/recruiter-agent/utils/candidate-lane-registry.util';

const closedRow = {
  id: 'candidate-1',
  personId: 'person-1',
  projectId: 'project-1',
  candidateFlags: { startChat: true, stopChat: true },
  candConversationStatus: 'CLOSED',
  isProjectActive: true,
};

const personRow = {
  id: 'person-1',
  number: '9900000202',
  callingCode: '+91',
  countryCode: 'IN',
  additionalPhones: null,
};

const buildService = (rows: unknown[]) => {
  const keys = new Set<string>();
  const save = jest.fn();
  const sendText = jest.fn(async (_to: string, text: string) => [
    { text, messageId: 'out-1' },
  ]);
  const getJobStatus = jest.fn().mockResolvedValue({
    role: 'Plant Head',
    isUpdateComingFromRecruiter: true,
  });

  registerCandidateLane({ getJobStatus } as never);

  return {
    save,
    sendText,
    getJobStatus,
    service: new ClosedCandidateInboundService(
      {
        findWorkspaceIdsByWhatsappIdentifiers: async () => ['workspace-1'],
        executeQueryAcrossWorkspaces: async (
          callback: (id: string, schema: string) => Promise<unknown>,
        ) => [await callback('workspace-1', 'schema')],
        executeWorkspaceRawQuery: async (query: string) =>
          query.includes('.person person') ? [personRow] : rows,
      } as never,
      {
        executeInWorkspaceContext: async (callback: () => Promise<unknown>) =>
          callback(),
        getRepository: async () => ({ save }),
      } as never,
      {
        sendText,
        markAsRead: jest.fn(),
        getAgentPhoneNumberId: () => 'agent',
      } as never,
      {
        setIfAbsent: async (key: string) =>
          keys.has(key) ? false : Boolean(keys.add(key)),
      } as never,
    ),
  };
};

const inbound = (id: string) => ({
  phoneNumber: '919900000202',
  message: { id, type: 'text', text: { body: 'Any update?' } },
});

describe('isClosedCandidateRow', () => {
  it.each([
    ['a stopped chat', {}, true],
    [
      'an open chat on a job that has ended',
      {
        candidateFlags: { startChat: true },
        candConversationStatus: null,
        isProjectActive: false,
      },
      true,
    ],
    [
      'an open chat',
      { candidateFlags: { startChat: true }, candConversationStatus: null },
      false,
    ],
    [
      'someone never contacted',
      {
        candidateFlags: {},
        candConversationStatus: 'NOT_CONTACTED',
        isProjectActive: false,
      },
      false,
    ],
    ['a wrong number', { candConversationStatus: 'WRONG_CONTACT' }, false],
  ])('handles %s', (_label, overrides, expected) => {
    expect(isClosedCandidateRow({ ...closedRow, ...overrides })).toBe(expected);
  });
});

describe('ClosedCandidateInboundService', () => {
  afterEach(() => registerCandidateLane(null));

  it('answers with the candidate view and passes the message on', async () => {
    const { service, sendText, getJobStatus, save } = buildService([closedRow]);

    await service.handleInbound(inbound('in-1'));

    expect(sendText).toHaveBeenCalledWith(
      '919900000202',
      expect.stringContaining("I'll come back to you"),
    );
    expect(sendText.mock.calls[0][1]).not.toMatch(/reject|closed|recruiter/i);
    expect(getJobStatus).toHaveBeenCalledWith(
      expect.objectContaining({ inboundText: 'Any update?' }),
    );
    expect(save).toHaveBeenCalledTimes(2);
  });

  it('tells the recruiter about a second message but replies once', async () => {
    const { service, sendText, getJobStatus } = buildService([closedRow]);

    await service.handleInbound(inbound('in-1'));
    await service.handleInbound(inbound('in-2'));

    expect(getJobStatus).toHaveBeenCalledTimes(2);
    expect(sendText).toHaveBeenCalledTimes(1);
  });

  it('ignores a redelivered webhook', async () => {
    const { service, getJobStatus } = buildService([closedRow]);

    await service.handleInbound(inbound('in-1'));
    await service.handleInbound(inbound('in-1'));

    expect(getJobStatus).toHaveBeenCalledTimes(1);
  });

  it('records a reaction without replying or telling the recruiter', async () => {
    const { service, sendText, getJobStatus, save } = buildService([closedRow]);

    await service.handleInbound({
      phoneNumber: '919900000202',
      message: { id: 'in-1', type: 'reaction' },
    });

    expect(save).toHaveBeenCalledTimes(1);
    expect(getJobStatus).not.toHaveBeenCalled();
    expect(sendText).not.toHaveBeenCalled();
  });

  it('never replies to someone who opted out of any job', async () => {
    const { service, sendText, save } = buildService([
      closedRow,
      {
        ...closedRow,
        id: 'candidate-2',
        candConversationStatus: 'CANDIDATE_OPTED_OUT',
      },
    ]);

    await service.handleInbound(inbound('in-1'));

    expect(sendText).not.toHaveBeenCalled();
    expect(save).toHaveBeenCalledTimes(1);
  });
});
