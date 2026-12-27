import { ClientLaneGuardService } from 'src/engine/core-modules/client-agent/services/client-lane-guard.service';

const WORKSPACE_ID = '11111111-1111-4111-8111-111111111111';

const buildService = ({
  otherFields = null as Record<string, unknown> | null,
  incrByResult = 1,
} = {}) => {
  const dataSource = {
    query: jest.fn(async (query: string) => {
      if (query.trim().startsWith('SELECT')) {
        return [{ id: 'client-1', otherFields }];
      }

      return [];
    }),
  };
  const cache = {
    incrBy: jest.fn().mockResolvedValue(incrByResult),
    set: jest.fn().mockResolvedValue(undefined),
  };
  const eventLogEmitterService = {
    isEnabled: jest.fn().mockReturnValue(true),
    createContext: jest.fn().mockReturnValue({
      insertWorkspaceEvent: jest.fn().mockResolvedValue({ success: true }),
    }),
  };

  const repository = { update: jest.fn().mockResolvedValue({ affected: 1 }) };
  const globalWorkspaceOrmManager = {
    executeInWorkspaceContext: (callback: () => Promise<unknown>) => callback(),
    getRepository: jest.fn().mockResolvedValue(repository),
  };

  return {
    service: new ClientLaneGuardService(
      dataSource as never,
      cache as never,
      eventLogEmitterService as never,
      globalWorkspaceOrmManager as never,
    ),
    repository,
    dataSource,
    cache,
    eventLogEmitterService,
  };
};

describe('ClientLaneGuardService', () => {
  it('reports a contact as opted out when the flag is set', async () => {
    const { service } = buildService({
      otherFields: { clientLaneOptOut: true },
    });

    await expect(
      service.isOptedOut({
        workspaceId: WORKSPACE_ID,
        clientContactId: 'client-1',
      }),
    ).resolves.toBe(true);
  });

  it('reports a contact as not opted out when the flag is absent', async () => {
    const { service } = buildService({ otherFields: {} });

    await expect(
      service.isOptedOut({
        workspaceId: WORKSPACE_ID,
        clientContactId: 'client-1',
      }),
    ).resolves.toBe(false);
  });

  it('writes the opt-out flag and audits it', async () => {
    const { service, repository, eventLogEmitterService } = buildService();

    await service.optOut({
      workspaceId: WORKSPACE_ID,
      clientContactId: 'client-1',
      projectId: 'project-1',
    });

    expect(repository.update).toHaveBeenCalledWith(['client-1'], {
      otherFields: expect.any(Function),
    });
    // Merged into the other keys, which hold the permission switches
    expect(repository.update.mock.calls[0][1].otherFields()).toMatch(
      /jsonb_set\(COALESCE\("otherFields"[^]*clientLaneOptOut/,
    );
    expect(
      eventLogEmitterService.createContext().insertWorkspaceEvent,
    ).toHaveBeenCalledWith(
      'Client Lane Event',
      expect.objectContaining({
        action: 'OPTED_OUT',
        clientContactId: 'client-1',
        projectId: 'project-1',
      }),
    );
  });

  it('allows outbound under the hourly cap', async () => {
    const { service } = buildService({ incrByResult: 5 });

    await expect(
      service.consumeOutboundSlot({
        workspaceId: WORKSPACE_ID,
        clientContactId: 'client-1',
      }),
    ).resolves.toBe(true);
  });

  it('blocks outbound over the hourly cap and audits the rate limit', async () => {
    const { service, eventLogEmitterService } = buildService({
      incrByResult: 21,
    });

    await expect(
      service.consumeOutboundSlot({
        workspaceId: WORKSPACE_ID,
        clientContactId: 'client-1',
      }),
    ).resolves.toBe(false);
    expect(
      eventLogEmitterService.createContext().insertWorkspaceEvent,
    ).toHaveBeenCalledWith(
      'Client Lane Event',
      expect.objectContaining({ action: 'RATE_LIMITED' }),
    );
  });

  it('does not emit when event logging is disabled', async () => {
    const { service, eventLogEmitterService } = buildService();
    eventLogEmitterService.isEnabled.mockReturnValue(false);

    service.audit({
      workspaceId: WORKSPACE_ID,
      action: 'INBOUND',
      clientContactId: 'client-1',
    });

    expect(eventLogEmitterService.createContext).not.toHaveBeenCalled();
  });
});
