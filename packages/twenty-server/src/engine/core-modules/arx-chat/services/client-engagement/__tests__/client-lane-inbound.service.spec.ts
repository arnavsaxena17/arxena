import { ClientLaneInboundService } from 'src/engine/core-modules/arx-chat/services/client-engagement/client-lane-inbound.service';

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
  isWorkspaceOwner = false,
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
      async (query: string, _params: unknown[], workspaceId: string) =>
        query.includes('.person person')
          ? personRows
          : (rowsByWorkspace[workspaceId] ?? []),
    ),
  };

  const userWorkspaceRepository = {
    query: jest
      .fn()
      .mockResolvedValue(isWorkspaceOwner ? [{ id: 'user-workspace-1' }] : []),
  };

  return {
    service: new ClientLaneInboundService(
      workspaceQueryService as never,
      userWorkspaceRepository as never,
    ),
  };
};

describe('ClientLaneInboundService', () => {
  it('ignores the same national number in another country', async () => {
    const { service } = buildService({
      rowsByWorkspace: {
        'workspace-1': [{ id: 'client-contact-1', workspaceMemberId: null }],
      },
    });

    await expect(
      service.isClientPhone({
        phoneNumber: '18850185934',
        phoneNumberId: '407894769081859',
      }),
    ).resolves.toBe(false);
  });

  it('matches a client contact on the full phone number', async () => {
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

  it('does not treat a workspace owner as a client of their own workspace', async () => {
    const { service } = buildService({
      rowsByWorkspace: {
        'workspace-1': [{ id: 'client-contact-1', workspaceMemberId: null }],
      },
      isWorkspaceOwner: true,
    });

    await expect(
      service.isClientPhone({
        phoneNumber: '918850185934',
        phoneNumberId: '407894769081859',
      }),
    ).resolves.toBe(false);
  });
});
