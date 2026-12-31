import { ProjectThreadContextService } from 'src/engine/metadata-modules/ai/ai-chat/services/project-thread-context.service';

describe('ProjectThreadContextService desk project', () => {
  const workspaceId = '91a39322-7e06-4547-89a0-dfd00c2dec21';
  const deskProjectId = '3a5dba11-9fdf-4311-84b9-889b2671bacc';

  const buildService = ({
    existingDeskProjectId = null as string | null,
    createdDeskProjectId = deskProjectId as string | null,
  } = {}) => {
    const transactionManager = {
      query: jest
        .fn()
        .mockResolvedValueOnce([]) // advisory lock
        .mockResolvedValueOnce(
          existingDeskProjectId ? [{ id: existingDeskProjectId }] : [],
        )
        .mockResolvedValueOnce(
          createdDeskProjectId ? [{ id: createdDeskProjectId }] : [],
        ),
    };
    const dataSource = {
      query: jest
        .fn()
        .mockResolvedValue(
          existingDeskProjectId ? [{ id: existingDeskProjectId }] : [],
        ),
      transaction: jest.fn(async (callback: (manager: unknown) => unknown) =>
        callback(transactionManager),
      ),
    };

    const service = new ProjectThreadContextService(
      dataSource as never,
      {} as never,
      {} as never,
      {} as never,
    );

    return { service, dataSource, transactionManager };
  };

  it('reuses the existing Desk project without opening a transaction', async () => {
    const { service, dataSource } = buildService({
      existingDeskProjectId: deskProjectId,
    });

    await expect(service.getOrCreateDeskProjectId(workspaceId)).resolves.toBe(
      deskProjectId,
    );
    expect(dataSource.transaction).not.toHaveBeenCalled();
  });

  it('creates the Desk project once when the workspace has none', async () => {
    const { service, transactionManager } = buildService();

    await expect(service.getOrCreateDeskProjectId(workspaceId)).resolves.toBe(
      deskProjectId,
    );

    const insertCall = transactionManager.query.mock.calls.find(([sql]) =>
      String(sql).includes('INSERT INTO'),
    );

    expect(insertCall).toBeDefined();
    // NOT NULL without a default in some workspaces
    expect(insertCall?.[0]).toContain('"createdByName"');
    expect(insertCall?.[0]).toContain('"updatedByName"');
    expect(insertCall?.[1]).toEqual([
      'Desk',
      expect.stringContaining('ad-hoc searches'),
      null,
    ]);
  });

  it('stamps the acting member as the Desk project recruiter', async () => {
    const { service, transactionManager } = buildService();
    const recruiterId = 'ae249cff-1f47-47ce-b831-742c7e6f2412';

    await service.getOrCreateDeskProjectId(workspaceId, recruiterId);

    const insertCall = transactionManager.query.mock.calls.find(([sql]) =>
      String(sql).includes('INSERT INTO'),
    );

    expect(insertCall?.[1]).toEqual([
      'Desk',
      expect.stringContaining('ad-hoc searches'),
      recruiterId,
    ]);
  });

  it('returns null instead of failing the turn when the lookup errors', async () => {
    const dataSource = {
      query: jest.fn().mockRejectedValue(new Error('relation does not exist')),
      transaction: jest.fn(),
    };
    const service = new ProjectThreadContextService(
      dataSource as never,
      {} as never,
      {} as never,
      {} as never,
    );

    await expect(
      service.getOrCreateDeskProjectId(workspaceId),
    ).resolves.toBeNull();
  });
});
