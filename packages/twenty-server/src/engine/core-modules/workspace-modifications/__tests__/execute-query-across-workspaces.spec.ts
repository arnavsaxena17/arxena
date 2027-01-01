import { WorkspaceQueryService } from 'src/engine/core-modules/workspace-modifications/workspace-modifications.service';

const POOL_SIZE = 2;
const WORKSPACE_IDS = [
  '20202020-0000-4000-8000-000000000001',
  '20202020-0000-4000-8000-000000000002',
  '20202020-0000-4000-8000-000000000003',
];

// A connection pool where a caller waits until somebody gives one back
const buildPool = () => {
  let free = POOL_SIZE;
  const waiting: Array<() => void> = [];
  const take = async () => {
    if (free === 0) {
      await new Promise<void>((resolve) => waiting.push(resolve));
    }
    free--;
  };
  const giveBack = async () => {
    free++;
    waiting.shift()?.();
  };

  return {
    query: async () => {
      await take();
      await Promise.resolve();
      await giveBack();

      return [{ exists: true }];
    },
    createQueryRunner: () => ({
      connect: take,
      startTransaction: async () => undefined,
      commitTransaction: async () => undefined,
      release: giveBack,
      manager: {},
    }),
  };
};

const buildService = (pool: ReturnType<typeof buildPool>) =>
  new WorkspaceQueryService(
    {} as never,
    {} as never,
    {} as never,
    pool as never,
    {} as never,
    {} as never,
    {} as never,
    {} as never,
    {} as never,
    {} as never,
    {} as never,
    {} as never,
    {} as never,
    {} as never,
    {} as never,
  );

describe('WorkspaceQueryService.executeQueryAcrossWorkspaces', () => {
  it('should finish when as many calls run at once as the pool has connections', async () => {
    const pool = buildPool();
    const service = buildService(pool);

    const results = await Promise.all(
      Array.from({ length: POOL_SIZE }, () =>
        service.executeQueryAcrossWorkspaces(
          async (workspaceId) => {
            await pool.query();

            return workspaceId;
          },
          { requiredTable: '_candidate', workspaceIds: [WORKSPACE_IDS[0]] },
        ),
      ),
    );

    expect(results).toEqual([[WORKSPACE_IDS[0]], [WORKSPACE_IDS[0]]]);
  });

  it('should keep going when one workspace fails and stop at the first result', async () => {
    jest.spyOn(console, 'error').mockImplementation(() => undefined);
    jest.spyOn(console, 'log').mockImplementation(() => undefined);
    const queryCallback = jest
      .fn()
      .mockRejectedValueOnce(new Error('broken schema'))
      .mockResolvedValueOnce('found');

    const results = await buildService(
      buildPool(),
    ).executeQueryAcrossWorkspaces(queryCallback, {
      workspaceIds: WORKSPACE_IDS,
    });

    expect(results).toEqual(['found']);
    expect(queryCallback).toHaveBeenCalledTimes(2);
  });
});
