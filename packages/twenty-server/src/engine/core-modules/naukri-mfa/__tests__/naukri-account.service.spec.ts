import { NaukriAccountService } from 'src/engine/core-modules/naukri-mfa/services/naukri-account.service';

const entry = (id: string, overrides: Record<string, unknown> = {}) => ({
  id,
  service: 'naukri',
  label: `Login ${id}`,
  accountIdentifier: `${id}@example.com`,
  status: 'ACTIVE',
  isShared: false,
  ...overrides,
});

const setup = (entries: ReturnType<typeof entry>[]) => {
  const store = new Map<string, unknown>();

  return new NaukriAccountService(
    { listEntries: async () => entries } as never,
    {
      get: async (key: string) => store.get(key),
      set: async (key: string, value: unknown) => store.set(key, value),
      del: async (key: string) => store.delete(key),
    } as never,
  );
};

const scope = {
  workspaceId: 'workspace',
  workspaceMemberId: 'member',
  threadId: 'thread',
};

describe('NaukriAccountService', () => {
  it('should use the only stored login without asking', async () => {
    const service = setup([entry('a'), entry('x', { service: 'linkedin' })]);

    expect(await service.resolve(scope)).toMatchObject({
      outcome: 'RESOLVED',
      account: { id: 'a' },
    });
  });

  it('should prefer the member own login over a shared one', async () => {
    const service = setup([entry('shared', { isShared: true }), entry('own')]);

    expect(await service.resolve(scope)).toMatchObject({
      account: { id: 'own' },
    });
  });

  it('should name the accounts instead of guessing between them', async () => {
    const resolution = await setup([entry('a'), entry('b')]).resolve(scope);

    expect(resolution).toMatchObject({ outcome: 'AMBIGUOUS' });
    expect(JSON.stringify(resolution)).toContain('b@example.com');
  });

  it('should keep the choice to the chat that made it', async () => {
    const service = setup([entry('a'), entry('b')]);

    await service.select({ ...scope, accountId: 'b' });

    expect(await service.resolve(scope)).toMatchObject({
      account: { id: 'b' },
    });
    expect(
      await service.resolve({ ...scope, threadId: 'other' }),
    ).toMatchObject({ outcome: 'AMBIGUOUS' });
  });

  it('should refuse an account the member cannot see', async () => {
    expect(
      await setup([entry('a')]).resolve({ ...scope, accountId: 'someone' }),
    ).toMatchObject({ outcome: 'NOT_FOUND' });
  });

  it('should fall back to the member desktop when no login is stored', async () => {
    expect(await setup([]).resolve(scope)).toEqual({ outcome: 'NONE' });
  });
});
