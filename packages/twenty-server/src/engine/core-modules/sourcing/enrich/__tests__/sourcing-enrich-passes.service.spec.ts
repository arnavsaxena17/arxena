import { SourcingEnrichPassesService } from 'src/engine/core-modules/sourcing/enrich/sourcing-enrich-passes.service';

const minutesAgo = (minutes: number) =>
  new Date(Date.now() - minutes * 60_000).toISOString();

const resdexRow = (
  id: string,
  linkAgeMinutes: number,
  naukriAccountId?: string,
) => ({
  id,
  otherFields: {
    dataSource: 'resdex_naukri',
    fitmentOutcome: 'pass',
    uniqueStringKey: `key-${id}`,
    profileUrl: `https://resdex.test/${id}/new`,
    profileLinkReadAt: minutesAgo(linkAgeMinutes),
    ...(naukriAccountId !== undefined && { naukriAccountId }),
  },
});

const setup = ({
  people,
  credits,
  events = [],
  phones = {},
  busyDesktops = [],
}: {
  people: ReturnType<typeof resdexRow>[];
  credits?: number;
  events?: Record<string, unknown>[];
  phones?: Record<string, string>;
  busyDesktops?: string[];
}) => {
  const append = jest.fn();
  const registerSandboxToken = jest.fn().mockResolvedValue(true);
  const emitToSandbox = jest.fn().mockResolvedValue(true);
  const repositories: Record<string, unknown[]> = {
    person: people.map(({ id }) => ({
      id: `person-${id}`,
      uniqueStringKey: `key-${id}`,
      phones: { primaryPhoneNumber: phones[id] ?? '' },
    })),
    candidate: people.map(({ id }) => ({
      id: `candidate-${id}`,
      peopleId: `person-${id}`,
    })),
    attachment: people.map(({ id }) => ({
      id: `cv-${id}`,
      targetCandidateId: `candidate-${id}`,
    })),
  };
  const service = new SourcingEnrichPassesService(
    { add: jest.fn() } as never,
    {
      get: jest.fn(async (key: string) =>
        busyDesktops.some((desktop) => key.endsWith(`paging:${desktop}`))
          ? 'paging'
          : undefined,
      ),
      set: jest.fn(),
      del: jest.fn(),
      acquireLock: jest.fn().mockResolvedValue(true),
    } as never,
    {
      read: jest.fn().mockResolvedValue([
        {
          kind: 'brief',
          at: '',
          ...(credits !== undefined && { naukriProfileCredits: credits }),
        },
        ...events,
      ]),
      append,
    } as never,
    { get: jest.fn().mockResolvedValue({ people }) } as never,
    {
      execute: jest.fn().mockResolvedValue({ success: true }),
      queueFullProfiles: jest.fn(),
    } as never,
    {} as never,
    {} as never,
    {
      isEnabled: () => true,
      seedExtension: jest.fn().mockResolvedValue({ ok: true }),
    } as never,
    {
      generateAccessToken: jest.fn().mockResolvedValue({ token: 'token' }),
    } as never,
    {
      hasSandboxExtension: jest.fn().mockResolvedValue(true),
      emitToSandbox,
      registerSandboxToken,
    } as never,
    { get: jest.fn().mockReturnValue('https://server.test') } as never,
    {
      executeInWorkspaceContext: (callback: () => unknown) => callback(),
      getRepository: jest.fn(async (_workspaceId: string, name: string) => ({
        find: async () => repositories[name],
        findOne: async () => ({ name: 'Project' }),
      })),
    } as never,
    {
      resolve: async ({ accountId }: { accountId?: string }) =>
        accountId === undefined
          ? { outcome: 'NONE' }
          : accountId === 'removed'
            ? { outcome: 'NOT_FOUND', message: '' }
            : { outcome: 'RESOLVED', account: { id: accountId } },
    } as never,
  );

  return { service, append, emitToSandbox };
};

const job = {
  workspaceId: 'workspace',
  projectId: 'project',
  workspaceMemberId: 'member',
  userId: 'user',
};

const openedEvent = (id: string) => ({
  kind: 'enrich',
  at: '',
  savedToCrm: [id],
  linkedinFetched: [],
  naukriOpened: [id],
  naukriOpenedUrls: [`https://resdex.test/${id}/old`],
  resdexCredits: 1,
  pending: [],
});

describe('SourcingEnrichPassesService', () => {
  it('tells the agent when a selected ID cannot be opened from the People tab', async () => {
    const { service, emitToSandbox } = setup({
      people: [resdexRow('tab-row', 1)],
      credits: 1,
    });
    const enqueue = jest.spyOn(service, 'enqueue');

    const result = await new OpenPassedProfilesTool(service).execute(
      { action: 'open', projectId: job.projectId, rowIds: ['crm-candidate'] },
      job as never,
    );

    expect(result.success).toBe(false);
    expect(result.error).toContain('People-tab row ID');
    expect(enqueue).not.toHaveBeenCalled();
    expect(emitToSandbox).not.toHaveBeenCalled();
  });

  it('should not spend a credit on a Resdex link that has expired', async () => {
    const { service, append, emitToSandbox } = setup({
      people: [resdexRow('fresh', 1), resdexRow('stale', 60)],
      credits: 10,
    });

    await service.run({ ...job, rowKeys: ['fresh', 'stale'] });

    expect(emitToSandbox.mock.calls[0][2].urls).toEqual([
      'https://resdex.test/fresh/new',
    ]);
    expect(append.mock.calls[0][2]).toMatchObject({
      naukriOpened: ['fresh'],
      resdexCredits: 1,
      pending: ['stale'],
    });
  });

  it('should open no Resdex profile when no credits were agreed', async () => {
    const { service, append, emitToSandbox } = setup({
      people: [resdexRow('fresh', 1)],
    });

    await service.run({ ...job, rowKeys: ['fresh'] });

    expect(emitToSandbox).not.toHaveBeenCalled();
    expect(append.mock.calls[0][2]).toMatchObject({
      naukriOpened: [],
      resdexCredits: 0,
      pending: ['fresh'],
      note: expect.stringContaining('no number of Naukri credits is agreed'),
    });
  });

  it('should give the last credit to an unopened pass before a reopen', async () => {
    const { service, append } = setup({
      people: [resdexRow('again', 1), resdexRow('first', 1)],
      credits: 2,
      events: [openedEvent('again')],
    });

    await service.run({ ...job, rowKeys: ['first'], refreshKeys: ['again'] });

    expect(append.mock.calls[0][2]).toMatchObject({
      naukriOpened: ['first'],
      pending: ['again'],
    });
  });

  it('should not reopen a profile that already has its phone and CV', async () => {
    const { service, append, emitToSandbox } = setup({
      people: [resdexRow('done', 1)],
      credits: 10,
      events: [openedEvent('done')],
      phones: { done: '9000000000' },
    });

    await service.run({ ...job, rowKeys: [], refreshKeys: ['done'] });

    expect(emitToSandbox).not.toHaveBeenCalled();
    expect(append).not.toHaveBeenCalled();
  });

  it('should reopen only paid profiles, up to the limit, at the credit cap', async () => {
    const { service, append, emitToSandbox } = setup({
      people: [
        resdexRow('paid', 1),
        resdexRow('paidToo', 1),
        resdexRow('waiting', 1),
      ],
      credits: 2,
      events: [
        openedEvent('paid'),
        { ...openedEvent('paidToo'), pending: ['waiting'] },
      ],
    });

    await service.run({
      ...job,
      rowKeys: [],
      refreshKeys: ['paid', 'paidToo'],
      paidLimit: 1,
    });

    expect(emitToSandbox.mock.calls).toHaveLength(1);
    expect(append.mock.calls[0][2]).toMatchObject({
      naukriOpened: ['paid'],
      pending: ['waiting'],
    });
  });

  it('should open each profile in the account that found it', async () => {
    const { service, append, emitToSandbox } = setup({
      people: [resdexRow('one', 1, 'a'), resdexRow('two', 1, 'b')],
      credits: 10,
    });

    await service.run({ ...job, rowKeys: ['one', 'two'] });

    expect(
      emitToSandbox.mock.calls.map(([, , payload, accountId]) => [
        accountId,
        payload.urls,
      ]),
    ).toEqual([
      ['a', ['https://resdex.test/one/new']],
      ['b', ['https://resdex.test/two/new']],
    ]);
    expect(append.mock.calls[0][2]).toMatchObject({ resdexCredits: 2 });
  });

  it('should keep opening other accounts when one is busy or removed', async () => {
    const { service, append } = setup({
      people: [
        resdexRow('busy', 1, 'a'),
        resdexRow('gone', 1, 'removed'),
        resdexRow('open', 1, 'b'),
      ],
      credits: 10,
      busyDesktops: ['workspace:member:a'],
    });

    await service.run({ ...job, rowKeys: ['busy', 'gone', 'open'] });

    expect(append.mock.calls[0][2]).toMatchObject({
      naukriOpened: ['open'],
      pending: ['busy', 'gone'],
      resdexCredits: 1,
    });
  });
});
import { OpenPassedProfilesTool } from 'src/engine/core-modules/sourcing/enrich/open-passed-profiles.tool';
