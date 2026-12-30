import {
  CandidateLaneInboundService,
  isEngagedCandidateRow,
} from 'src/engine/core-modules/arx-chat/services/candidate-engagement/candidate-lane-inbound.service';

const personRow = {
  id: 'person-1',
  number: '8850185934',
  callingCode: '+91',
  countryCode: 'IN',
  additionalPhones: null,
};

const buildService = ({
  workspaceIds = ['workspace-1'],
  rowsByWorkspace = {} as Record<string, unknown[]>,
  personRows = [personRow],
  boundRecruiter = false,
  isClient = false,
  isClosedCandidate = false,
  decisionsConfigured = false,
  decisionChoice = null as string | null,
  decisionConfidence = 0.9,
} = {}) => {
  const workspaceQueryService = {
    getDataSourceSchema: () => 'workspace_test',
    findWorkspaceIdsByWhatsappIdentifiers: jest
      .fn()
      .mockResolvedValue(workspaceIds),
    executeQueryAcrossWorkspaces: jest.fn(
      async (
        callback: (
          workspaceId: string,
          schema: string,
        ) => Promise<string | null>,
      ) => {
        const results: Array<string | null> = [];

        for (const workspaceId of workspaceIds) {
          const result = await callback(
            workspaceId,
            `workspace_${workspaceId}`,
          );

          if (result) {
            results.push(result);
          }
        }

        return results;
      },
    ),
    executeWorkspaceRawQuery: jest.fn(
      async (query: string, _params: unknown[], workspaceId: string) =>
        query.includes('agentChatThread') ? [{ message: 'Checking access token=secret', active: true, quoted: true, direction: 'agent_out' }] : query.includes('.person person')
          ? personRows
          : (rowsByWorkspace[workspaceId] ?? []),
    ),
  };

  const decisionsService = {
    isConfigured: jest.fn(() => decisionsConfigured),
    evaluate: jest.fn(async () => ({
      model: 'test',
      answers: decisionChoice
        ? {
            lane: {
              type: 'choice',
              choice: decisionChoice,
              probabilities: { [decisionChoice]: decisionConfidence },
            },
          }
        : {},
    })),
  };

  const userWorkspaceRepository = {
    findOne: jest
      .fn()
      .mockResolvedValue(boundRecruiter ? { id: 'user-workspace-1', workspaceId: 'workspace-1' } : null),
  };

  const clientLaneInboundService = {
    isClientPhone: jest.fn().mockResolvedValue(isClient),
  };

  const closedCandidateInboundService = {
    isClosedCandidatePhone: jest.fn().mockResolvedValue(isClosedCandidate),
  };

  return {
    service: new CandidateLaneInboundService(
      workspaceQueryService as never,
      decisionsService as never,
      userWorkspaceRepository as never,
      clientLaneInboundService as never,
      closedCandidateInboundService as never,
    ),
    decisionsService,
    clientLaneInboundService,
  };
};

const engagedCandidateRow = {
  id: 'candidate-1',
  candidateFlags: { startChat: true, stopChat: false },
  candConversationStatus: 'WAITING',
};

describe('isEngagedCandidateRow', () => {
  it('treats an open startChat as engaged', () => {
    expect(isEngagedCandidateRow(engagedCandidateRow)).toBe(true);
  });

  it('treats a stopped chat as not engaged', () => {
    expect(
      isEngagedCandidateRow({
        ...engagedCandidateRow,
        candidateFlags: { startChat: true, stopChat: true },
      }),
    ).toBe(false);
  });

  it('treats a terminal conversation status as not engaged', () => {
    expect(
      isEngagedCandidateRow({
        ...engagedCandidateRow,
        candConversationStatus: 'CANDIDATE_OPTED_OUT',
      }),
    ).toBe(false);
  });

  it('treats an open outreach sequence as engaged', () => {
    expect(
      isEngagedCandidateRow({
        id: 'candidate-1',
        candidateFlags: { startOutreach: true, stopOutreach: false },
        candConversationStatus: null,
      }),
    ).toBe(true);
  });

  it('treats a candidate with no chat started as not engaged', () => {
    expect(
      isEngagedCandidateRow({
        id: 'candidate-1',
        candidateFlags: { startChat: false, stopChat: false },
        candConversationStatus: 'NOT_CONTACTED',
      }),
    ).toBe(false);
  });
});

describe('CandidateLaneInboundService', () => {
  it('ignores the same national number in another country', async () => {
    const { service } = buildService({
      rowsByWorkspace: { 'workspace-1': [engagedCandidateRow] },
    });

    await expect(
      service.isEngagedCandidatePhone({
        phoneNumber: '18850185934',
        phoneNumberId: '407894769081859',
      }),
    ).resolves.toBe(false);
  });

  it('matches an engaged candidate on the full phone number', async () => {
    const { service } = buildService({
      rowsByWorkspace: { 'workspace-1': [engagedCandidateRow] },
    });

    await expect(
      service.isEngagedCandidatePhone({
        phoneNumber: '918850185934',
        phoneNumberId: '407894769081859',
      }),
    ).resolves.toBe(true);
  });

  it('ignores a candidate whose chat was stopped', async () => {
    const { service } = buildService({
      rowsByWorkspace: {
        'workspace-1': [
          {
            ...engagedCandidateRow,
            candidateFlags: { startChat: true, stopChat: true },
          },
        ],
      },
    });

    await expect(
      service.isEngagedCandidatePhone({
        phoneNumber: '918850185934',
        phoneNumberId: '407894769081859',
      }),
    ).resolves.toBe(false);
  });

  it('returns false when no workspace matches the number', async () => {
    const { service } = buildService({ workspaceIds: [] });

    await expect(
      service.isEngagedCandidatePhone({
        phoneNumber: '918850185934',
        phoneNumberId: '407894769081859',
      }),
    ).resolves.toBe(false);
  });

  it('returns false for a phone shorter than 10 digits', async () => {
    const { service } = buildService();

    await expect(
      service.isEngagedCandidatePhone({
        phoneNumber: '12345',
        phoneNumberId: '407894769081859',
      }),
    ).resolves.toBe(false);
  });

  it('routes an engaged candidate who is not a bound recruiter to the candidate lane', async () => {
    const { service, decisionsService } = buildService({
      rowsByWorkspace: { 'workspace-1': [engagedCandidateRow] },
    });

    await expect(
      service.resolveLaneForInbound({
        phoneNumber: '918850185934',
        phoneNumberId: '407894769081859',
        text: 'Yes sure that works',
      }),
    ).resolves.toBe('candidate');
    expect(decisionsService.evaluate).not.toHaveBeenCalled();
  });

  it('routes a bound recruiter with no candidate conversation to the recruiter lane', async () => {
    const { service } = buildService({
      rowsByWorkspace: { 'workspace-1': [] },
      boundRecruiter: true,
    });

    await expect(
      service.resolveLaneForInbound({
        phoneNumber: '918850185934',
        phoneNumberId: '407894769081859',
        text: 'show me candidates for the desk role',
      }),
    ).resolves.toBe('recruiter');
  });

  it('checks a new sender against client contacts before routing a greeting', async () => {
    const { service, clientLaneInboundService, decisionsService } =
      buildService({
        rowsByWorkspace: { 'workspace-1': [] },
        isClient: true,
      });
    const input = {
      phoneNumber: '918850185934',
      phoneNumberId: '407894769081859',
      workspaceId: 'workspace-1',
      scanAllWorkspaces: false,
      text: 'Hi',
    };
    await expect(service.resolveLaneForInbound(input)).resolves.toBe('client');
    expect(clientLaneInboundService.isClientPhone).toHaveBeenCalledWith({
      phoneNumber: input.phoneNumber,
      phoneNumberId: input.phoneNumberId,
      workspaceId: input.workspaceId,
      scanAllWorkspaces: false,
    });
    expect(decisionsService.evaluate).not.toHaveBeenCalled();
  });

  it.each([
    [{}, 'closed_candidate'],
    [{ isClient: true }, 'client'],
    [{ boundRecruiter: true }, 'recruiter'],
  ])('routes a closed candidate with %j to %s', async (roles, lane) => {
    const { service } = buildService({ isClosedCandidate: true, ...roles });

    await expect(
      service.resolveLaneForInbound({
        phoneNumber: '918850185934',
        phoneNumberId: '407894769081859',
        text: 'Any update?',
      }),
    ).resolves.toBe(lane);
  });

  it('keeps a dual-role candidate reply on the candidate lane', async () => {
    const { service, decisionsService } = buildService({
      rowsByWorkspace: { 'workspace-1': [engagedCandidateRow] },
      boundRecruiter: true,
      decisionsConfigured: true,
      decisionChoice: 'candidate_reply',
    });

    await expect(
      service.resolveLaneForInbound({
        phoneNumber: '918850185934',
        phoneNumberId: '407894769081859',
        text: 'Yes sure that works',
      }),
    ).resolves.toBe('candidate');
    expect(decisionsService.evaluate).toHaveBeenCalledWith(expect.objectContaining({
      state: expect.objectContaining({ recentRecruiterChat: [expect.objectContaining({
        active: true, quoted: true, message: 'Checking access token: [REDACTED]',
      })] }),
    }));
  });

  it('keeps a dual-role recruiter command on the recruiter lane', async () => {
    const { service } = buildService({
      rowsByWorkspace: { 'workspace-1': [engagedCandidateRow] },
      boundRecruiter: true,
      decisionsConfigured: true,
      decisionChoice: 'recruiter_command',
    });

    await expect(
      service.resolveLaneForInbound({
        phoneNumber: '918850185934',
        phoneNumberId: '407894769081859',
        text: 'show me candidates for the desk role',
      }),
    ).resolves.toBe('recruiter');
  });

  it('falls back to the candidate lane when the decision is unsure', async () => {
    const { service } = buildService({
      rowsByWorkspace: { 'workspace-1': [engagedCandidateRow] },
      boundRecruiter: true,
      decisionsConfigured: true,
      decisionChoice: 'recruiter_command',
      decisionConfidence: 0.4,
    });

    await expect(
      service.resolveLaneForInbound({
        phoneNumber: '918850185934',
        phoneNumberId: '407894769081859',
        text: 'ok',
      }),
    ).resolves.toBe('candidate');
  });

  it('falls back to the candidate lane when the decision model is unavailable', async () => {
    const { service, decisionsService } = buildService({
      rowsByWorkspace: { 'workspace-1': [engagedCandidateRow] },
      boundRecruiter: true,
      decisionsConfigured: false,
    });

    await expect(
      service.resolveLaneForInbound({
        phoneNumber: '918850185934',
        phoneNumberId: '407894769081859',
        text: 'ok',
      }),
    ).resolves.toBe('candidate');
    expect(decisionsService.evaluate).not.toHaveBeenCalled();
  });

  it('sends a client with a login to the client lane without reading the text', async () => {
    const { service, decisionsService } = buildService({
      rowsByWorkspace: { 'workspace-1': [] },
      boundRecruiter: true,
      isClient: true,
      decisionsConfigured: true,
      decisionChoice: 'recruiter_command',
    });

    await expect(
      service.resolveLaneForInbound({
        phoneNumber: '918850185934',
        phoneNumberId: '407894769081859',
        text: 'Can you check the status of the job ops head?',
      }),
    ).resolves.toBe('client');
    expect(decisionsService.evaluate).not.toHaveBeenCalled();
  });

  it('keeps a client who is an engaged candidate off the recruiter lane', async () => {
    const { service, decisionsService } = buildService({
      rowsByWorkspace: { 'workspace-1': [engagedCandidateRow] },
      boundRecruiter: true,
      isClient: true,
      decisionsConfigured: true,
      decisionChoice: 'recruiter_command',
    });

    await expect(
      service.resolveLaneForInbound({
        phoneNumber: '918850185934',
        phoneNumberId: '407894769081859',
        text: 'show me candidates for the desk role',
      }),
    ).resolves.toBe('candidate');
    expect(decisionsService.evaluate).not.toHaveBeenCalled();
  });

  it('treats a wamid owned by a candidate chat message as candidate-lane', async () => {
    const { service } = buildService({
      rowsByWorkspace: { 'workspace-1': [{ id: 'chat-message-1' }] },
    });

    await expect(
      service.isCandidateLaneMessageId({
        externalMessageId: 'wamid.CANDIDATE.1',
        phoneNumberId: '407894769081859',
      }),
    ).resolves.toBe(true);
  });

  it('treats a wamid with no candidate chat message as agent-lane', async () => {
    const { service } = buildService({
      rowsByWorkspace: { 'workspace-1': [] },
    });

    await expect(
      service.isCandidateLaneMessageId({
        externalMessageId: 'wamid.AGENT.1',
        phoneNumberId: '407894769081859',
      }),
    ).resolves.toBe(false);
  });
});
