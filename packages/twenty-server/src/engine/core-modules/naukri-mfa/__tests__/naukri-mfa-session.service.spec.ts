import { NaukriMfaSessionService } from 'src/engine/core-modules/naukri-mfa/services/naukri-mfa-session.service';
import { hashPublicToken } from 'src/engine/core-modules/public-token-link/utils/public-token-link.util';

const createCacheStorage = () => {
  const store = new Map<string, { value: unknown; ttl?: number }>();

  return {
    store,
    get: jest.fn(async (key: string) => store.get(key)?.value),
    set: jest.fn(async (key: string, value: unknown, ttl?: number) => {
      store.set(key, { value, ttl });
    }),
    del: jest.fn(async (key: string) => {
      store.delete(key);
    }),
  };
};

const buildService = () => {
  const cacheStorage = createCacheStorage();
  const service = new NaukriMfaSessionService(cacheStorage as never);

  return { service, cacheStorage };
};

const baseInput = {
  workspaceId: 'workspace-1',
  workspaceMemberId: 'member-1',
  threadId: 'thread-1',
  naukriToken: 'naukri-token',
  frames: ['frame-1', 'frame-2', 'frame-3'],
  expiresAt: Date.now() + 300_000,
};

describe('NaukriMfaSessionService', () => {
  it('stores only the hash of the share token and returns the raw token once', async () => {
    const { service, cacheStorage } = buildService();

    const { shareToken } = await service.create(baseInput);

    expect(shareToken).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(cacheStorage.store.has(`session:${hashPublicToken(shareToken)}`)).toBe(
      true,
    );
    expect(cacheStorage.store.has(`session:${shareToken}`)).toBe(false);
  });

  it('resolves a session by its raw share token', async () => {
    const { service } = buildService();
    const { shareToken } = await service.create(baseInput);

    const session = await service.get(shareToken);

    expect(session?.naukriToken).toBe('naukri-token');
    expect(session?.frames).toEqual(['frame-1', 'frame-2', 'frame-3']);
    expect(session?.status).toBe('PENDING');
  });

  it('rejects a malformed share token without touching the cache', async () => {
    const { service, cacheStorage } = buildService();

    expect(await service.get('not-a-token')).toBeNull();
    expect(cacheStorage.get).not.toHaveBeenCalled();
  });

  it('reports an expired pending session as EXPIRED', async () => {
    const { service } = buildService();
    const { shareToken } = await service.create({
      ...baseInput,
      expiresAt: Date.now() - 1_000,
    });

    const session = await service.get(shareToken);

    expect(session?.status).toBe('EXPIRED');
  });

  it('keeps a terminal status final', async () => {
    const { service } = buildService();
    const { shareToken } = await service.create(baseInput);
    const tokenHash = hashPublicToken(shareToken);

    await service.updateStatus({
      tokenHash,
      status: 'SUCCESS',
      loginUrl: 'https://recruit.naukri.com/',
    });

    const afterLatePoll = await service.updateStatus({
      tokenHash,
      status: 'PENDING',
    });

    expect(afterLatePoll?.status).toBe('SUCCESS');
    expect(afterLatePoll?.loginUrl).toBe('https://recruit.naukri.com/');
  });

  it('remembers the latest session for a thread', async () => {
    const { service } = buildService();
    const { shareToken } = await service.create(baseInput);

    const latest = await service.getLatestForThread({
      workspaceId: 'workspace-1',
      threadId: 'thread-1',
    });

    expect(latest?.tokenHash).toBe(hashPublicToken(shareToken));
    expect(latest?.session.naukriToken).toBe('naukri-token');
  });

  it('revokes the session and the thread pointer', async () => {
    const { service } = buildService();
    const { shareToken } = await service.create(baseInput);

    await service.revoke(shareToken);

    expect(await service.get(shareToken)).toBeNull();
    expect(
      await service.getLatestForThread({
        workspaceId: 'workspace-1',
        threadId: 'thread-1',
      }),
    ).toBeNull();
  });
});
