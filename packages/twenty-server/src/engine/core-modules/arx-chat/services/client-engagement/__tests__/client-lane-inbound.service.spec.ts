import { ClientLaneInboundService } from 'src/engine/core-modules/arx-chat/services/client-engagement/client-lane-inbound.service';

const buildService = ({
  workspaceIds = ['workspace-1'],
  rowsByWorkspace = {} as Record<string, unknown[]>,
  boundRecruiter = false,
  decisionsConfigured = false,
  decisionChoice = null as string | null,
  decisionConfidence = 0.9,
} = {}) => {
  const workspaceQueryService = {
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
      async (_query: string, _params: unknown[], workspaceId: string) =>
        rowsByWorkspace[workspaceId] ?? [],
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
      .mockResolvedValue(boundRecruiter ? { id: 'user-workspace-1' } : null),
  };

  return {
    service: new ClientLaneInboundService(
      workspaceQueryService as never,
      decisionsService as never,
      userWorkspaceRepository as never,
    ),
    decisionsService,
  };
};

describe('ClientLaneInboundService', () => {
  it('matches a client contact by the last 10 digits of the phone', async () => {
    const { service } = buildService({
      rowsByWorkspace: {
        'workspace-1': [{ id: 'client-contact-1', workspaceMemberId: null }],
      },
    });

    await expect(
      service.isClientPhone({
        phoneNumber: '918850185934',
        phoneNumberId: '407894769081859',
      }),
    ).resolves.toBe(true);
  });

  it('returns false when no client contact matches', async () => {
    const { service } = buildService({ rowsByWorkspace: {} });

    await expect(
      service.isClientPhone({
        phoneNumber: '918850185934',
        phoneNumberId: '407894769081859',
      }),
    ).resolves.toBe(false);
  });

  it('routes a client-only phone to the client lane', async () => {
    const { service } = buildService({
      rowsByWorkspace: {
        'workspace-1': [{ id: 'client-contact-1', workspaceMemberId: null }],
      },
    });

    await expect(
      service.resolveLaneForInbound({
        phoneNumber: '918850185934',
        phoneNumberId: '407894769081859',
        text: 'We need a plant head in Pune',
      }),
    ).resolves.toBe('client');
  });

  it('keeps a dual-role recruiter command on the recruiter lane', async () => {
    const { service } = buildService({
      rowsByWorkspace: {
        'workspace-1': [{ id: 'client-contact-1', workspaceMemberId: null }],
      },
      boundRecruiter: true,
      decisionsConfigured: true,
      decisionChoice: 'recruiter_command',
    });

    await expect(
      service.resolveLaneForInbound({
        phoneNumber: '918850185934',
        phoneNumberId: '407894769081859',
        text: 'find me 5 engineers',
      }),
    ).resolves.toBe('recruiter');
  });

  it('falls back to the client lane when the decision model is unavailable', async () => {
    const { service } = buildService({
      rowsByWorkspace: {
        'workspace-1': [{ id: 'client-contact-1', workspaceMemberId: null }],
      },
      boundRecruiter: true,
      decisionsConfigured: false,
    });

    await expect(
      service.resolveLaneForInbound({
        phoneNumber: '918850185934',
        phoneNumberId: '407894769081859',
        text: 'Any update on the shortlist?',
      }),
    ).resolves.toBe('client');
  });
});
