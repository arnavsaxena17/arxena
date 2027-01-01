import { NaukriSource } from 'src/engine/core-modules/sourcing/sources/naukri.source';
import { SourcingLookOnlyResult } from 'src/engine/core-modules/sourcing/sources/sourcing-page.type';

// No login in the vault: the member's own desktop, as before accounts
const noStoredLogin = {
  resolve: async () => ({ outcome: 'NONE' }),
  select: async () => undefined,
};

describe('NaukriSource Resdex tab matching', () => {
  it('should follow the search group once the page size changes the sid', async () => {
    const cached = new Map<string, unknown>();
    const setPageSize = jest.fn().mockResolvedValue({
      ok: true,
      url: 'https://resdex.naukri.com/v3/search?sid=222&resPerPage=160&sidGroupId=group-1',
    });
    const captureResdexPage = jest.fn().mockResolvedValue({
      ok: true,
      tuples: [],
      totalResumes: 400,
      sid: '222',
      sidGroupId: 'group-1',
    });
    const source = new NaukriSource(
      { isEnabled: () => true, setPageSize, captureResdexPage } as never,
      {} as never,
      {
        getTransformer: () => ({ transform: async () => [] }),
      } as never,
      {
        get: async (key: string) => cached.get(key),
        set: async (key: string, value: unknown) => cached.set(key, value),
        setIfAbsent: async () => true,
        del: async (key: string) => cached.delete(key),
      } as never,
      noStoredLogin as never,
    );

    source.waitBetweenPages = async () => undefined;

    const request = {
      entity: 'people',
      variant: 'resdex',
      query: { url: 'sid=111' },
      context: { workspaceId: 'workspace', workspaceMemberId: 'member' },
    };

    await source.fetchPage(request as never);
    await source.fetchPage({ ...request, pageToken: '2' } as never);

    expect(setPageSize.mock.calls[0][0]).toMatchObject({
      tabUrlContains: '111',
    });
    expect(captureResdexPage.mock.calls[0][0]).toMatchObject({
      tabUrlContains: 'group-1',
    });
    expect(captureResdexPage.mock.calls[1][0]).toMatchObject({
      pageNo: 2,
      tabUrlContains: 'group-1',
      allowOnlySearch: false,
    });
  });

  it('should resume the search a position came from, not the one open now', async () => {
    const url =
      'https://resdex.naukri.com/v3/search?sid=1&resPerPage=160&sidGroupId=tiles';
    const cached = new Map<string, unknown>();
    const setPageSize = jest
      .fn()
      .mockResolvedValueOnce({ ok: true, url })
      .mockResolvedValue({ ok: false, error: 'NO_TAB' });
    const source = new NaukriSource(
      {
        isEnabled: () => true,
        setPageSize,
        captureResdexPage: jest.fn().mockResolvedValue({
          ok: true,
          tuples: Array.from({ length: 160 }, () => ({})),
          totalResumes: 400,
          sid: '1',
          sidGroupId: 'tiles',
        }),
      } as never,
      {} as never,
      { transformCandidatesBatch: async () => [] } as never,
      {
        get: async (key: string) => cached.get(key),
        set: async (key: string, value: unknown) => cached.set(key, value),
        setIfAbsent: async () => true,
        del: async (key: string) => cached.delete(key),
      } as never,
      noStoredLogin as never,
    );

    source.waitBetweenPages = async () => undefined;

    const request = {
      entity: 'people',
      variant: 'resdex',
      query: {},
      context: { workspaceId: 'workspace', workspaceMemberId: 'member' },
    };
    const first = await source.fetchPage(request as never);

    expect(first.nextPageToken).toBe('2|tiles');
    await expect(
      source.fetchPage({
        ...request,
        pageToken: first.nextPageToken,
      } as never),
    ).rejects.toThrow(url);
    expect(setPageSize.mock.calls[1][0]).toMatchObject({
      tabUrlContains: 'tiles',
      allowOnlySearch: false,
    });
  });

  describe('when the page misbehaves', () => {
    const url =
      'https://resdex.naukri.com/v3/search?sid=1&resPerPage=160&sidGroupId=tiles';
    const page = {
      ok: true,
      tuples: [],
      totalResumes: 0,
      sid: '1',
      sidGroupId: 'tiles',
    };
    const build = (
      setPageSize: jest.Mock,
      captureResdexPage: jest.Mock,
      savedUrl?: string,
    ) => {
      const source = new NaukriSource(
        { isEnabled: () => true, setPageSize, captureResdexPage } as never,
        {
          relogin: async () => ({ outcome: 'FAILED', message: 'no login' }),
        } as never,
        { transformCandidatesBatch: async () => [] } as never,
        {
          get: async (key: string) =>
            key.startsWith('naukri-search-url:') ? savedUrl : undefined,
          set: async () => undefined,
          setIfAbsent: async () => true,
          del: async () => undefined,
        } as never,
        noStoredLogin as never,
      );

      source.waitBetweenPages = async () => undefined;

      return source;
    };
    const request = {
      entity: 'people',
      variant: 'resdex',
      query: {},
      context: { workspaceId: 'workspace', workspaceMemberId: 'member' },
    } as never;

    it('should reload and read the page again without telling the agent', async () => {
      const setPageSize = jest.fn().mockResolvedValue({ ok: true, url });
      const capture = jest
        .fn()
        .mockResolvedValueOnce({ ok: false, error: 'NO_LISTING_RESPONSE' })
        .mockResolvedValueOnce({ ok: false, error: 'SCRIPT_FAILED' })
        .mockResolvedValue(page);

      await expect(
        build(setPageSize, capture).fetchPage(request),
      ).resolves.toMatchObject({ providerTotal: 0 });
      expect(setPageSize.mock.calls.map(([options]) => options.reload)).toEqual(
        [false, true, true],
      );
    });

    it('should give up after three attempts and name the failure', async () => {
      const setPageSize = jest
        .fn()
        .mockResolvedValue({ ok: false, error: 'PAGE_SIZE_NOT_SET' });

      await expect(
        build(setPageSize, jest.fn()).fetchPage(request),
      ).rejects.toThrow('PAGE_SIZE_NOT_SET');
      expect(setPageSize).toHaveBeenCalledTimes(3);
    });

    it('should not retry an expired login', async () => {
      const setPageSize = jest
        .fn()
        .mockResolvedValue({ ok: false, error: 'NAUKRI_LOGGED_OUT' });

      await expect(
        build(setPageSize, jest.fn()).fetchPage(request),
      ).rejects.toThrow('session has expired');
      expect(setPageSize).toHaveBeenCalledTimes(1);
    });

    it('should pass the saved address so a closed search can be reopened', async () => {
      const setPageSize = jest.fn().mockResolvedValue({ ok: true, url });

      await build(
        setPageSize,
        jest.fn().mockResolvedValue(page),
        url,
      ).fetchPage({ ...(request as object), pageToken: '2|tiles' } as never);

      expect(setPageSize.mock.calls[0][0]).toMatchObject({ openUrl: url });
    });
  });
});

describe('NaukriSource typed Resdex search', () => {
  const url =
    'https://resdex.naukri.com/v3/search?sid=9&resPerPage=160&sidGroupId=plant-heads';
  const build = (runResdexSearch: jest.Mock) => {
    const setPageSize = jest.fn().mockResolvedValue({ ok: true, url });
    const captureResdexPage = jest.fn().mockResolvedValue({
      ok: true,
      tuples: Array.from({ length: 160 }, () => ({})),
      totalResumes: 400,
      sid: '9',
      sidGroupId: 'plant-heads',
    });
    const source = new NaukriSource(
      {
        isEnabled: () => true,
        runResdexSearch,
        setPageSize,
        captureResdexPage,
      } as never,
      {
        relogin: async () => ({ outcome: 'FAILED', message: 'no login' }),
      } as never,
      { transformCandidatesBatch: async () => [] } as never,
      {
        get: async () => undefined,
        set: async () => undefined,
        setIfAbsent: async () => true,
        del: async () => undefined,
      } as never,
      noStoredLogin as never,
    );

    source.waitBetweenPages = async () => undefined;

    return { source, setPageSize, captureResdexPage };
  };
  const request = {
    entity: 'people',
    variant: 'resdex',
    query: { resdex: { designation: 'plant head', minExperience: 15 } },
    context: { workspaceId: 'workspace', workspaceMemberId: 'member' },
  };

  it('should run the search on the first page and read its search group', async () => {
    const runResdexSearch = jest.fn().mockResolvedValue({
      ok: true,
      url,
      sid: '9',
      sidGroupId: 'plant-heads',
      totalResumes: 400,
      form: {},
      steps: [],
    });
    const { source, setPageSize, captureResdexPage } = build(runResdexSearch);

    const first = await source.fetchPage(request as never);

    expect(runResdexSearch).toHaveBeenCalledTimes(1);
    expect(runResdexSearch.mock.calls[0][0]).toMatchObject({
      designation: 'plant head',
    });
    expect(setPageSize.mock.calls[0][0]).toMatchObject({
      tabUrlContains: 'plant-heads',
    });
    expect(first.nextPageToken).toBe('2|plant-heads');

    await source.fetchPage({
      ...request,
      pageToken: first.nextPageToken,
    } as never);

    expect(runResdexSearch).toHaveBeenCalledTimes(1);
    expect(captureResdexPage.mock.calls[1][0]).toMatchObject({
      pageNo: 2,
      tabUrlContains: 'plant-heads',
    });
  });

  it('should run one search at a time in a browser', async () => {
    let active = 0;
    let mostAtOnce = 0;
    const held = new Set<string>();
    const { source } = build(
      jest.fn(async () => {
        active += 1;
        mostAtOnce = Math.max(mostAtOnce, active);
        await new Promise((resolve) => setTimeout(resolve, 1000));
        active -= 1;

        return { ok: true, url, sid: '9', sidGroupId: 'a', totalResumes: 400 };
      }),
    );

    Object.assign((source as unknown as { cache: object }).cache, {
      setIfAbsent: async (key: string) =>
        held.has(key) ? false : Boolean(held.add(key)),
      del: async (key: string) => held.delete(key),
    });

    const searches = Promise.all([
      source.fetchPage(request as never),
      source.fetchPage(request as never),
    ]);

    await jest.advanceTimersByTimeAsync(10_000);
    await searches;

    expect(mostAtOnce).toBe(1);
  });

  it('should refuse a pool over 1,000 without reading it', async () => {
    const runResdexSearch = jest.fn().mockResolvedValue({
      ok: true,
      url,
      sid: '9',
      sidGroupId: 'plant-heads',
      totalResumes: 4200,
      form: {},
      steps: [],
    });
    const { source, captureResdexPage } = build(runResdexSearch);

    await expect(source.fetchPage(request as never)).rejects.toThrow(
      /4200 profiles/,
    );
    expect(captureResdexPage).not.toHaveBeenCalled();
  });

  describe('countOnly', () => {
    const search = (totalResumes: number) =>
      jest.fn().mockResolvedValue({
        ok: true,
        url,
        sid: '9',
        sidGroupId: 'plant-heads',
        totalResumes,
        form: {},
        steps: [],
      });
    const lookOnly = (source: NaukriSource) =>
      source
        .fetchPage({
          ...request,
          query: { resdex: { ...request.query.resdex, countOnly: true } },
        } as never)
        .catch((error: unknown) => error);

    it('should list who matched, with their links', async () => {
      const { source } = build(search(1));

      jest.spyOn(source as never, 'fetchPageWithRetries').mockResolvedValue({
        normalized: {
          rows: [
            {
              name: 'Asha Verma',
              title: 'Plant Head',
              companyName: 'Kiln Works',
              otherFields: {
                inferredYearsExperience: 20,
                profileUrl: 'https://resdex.test/asha',
              },
            },
          ],
        },
      } as never);

      const result = await lookOnly(source);

      expect(result).toBeInstanceOf(SourcingLookOnlyResult);
      expect(result).toMatchObject({
        message: expect.stringMatching(/Nobody was saved.*lists every one/),
        result: {
          matches: 1,
          people: [
            {
              person: 'Asha Verma | Plant Head | Kiln Works | 20 yrs',
              profileUrl: 'https://resdex.test/asha',
            },
          ],
        },
      });
    });

    it('should say when the list is not everyone', async () => {
      const { source } = build(search(300));

      expect(await lookOnly(source)).toMatchObject({
        message: expect.stringContaining('may be further down'),
      });
    });

    it('should still count when the names cannot be read', async () => {
      const { source, captureResdexPage } = build(search(12));

      captureResdexPage.mockResolvedValue({ ok: false, error: 'NO_TAB' });

      expect(await lookOnly(source)).toMatchObject({
        message: expect.stringContaining('could not be read'),
        result: { matches: 12 },
      });
    });

    it('should not read a pool over 1,000', async () => {
      const { source, captureResdexPage } = build(search(1311));

      expect(await lookOnly(source)).toMatchObject({
        message: expect.stringContaining('Too many to list'),
      });
      expect(captureResdexPage).not.toHaveBeenCalled();
    });
  });

  it('should pass on the suggestions Naukri offered for a city it did not take', async () => {
    const runResdexSearch = jest.fn().mockResolvedValue({
      ok: false,
      error: 'LOCATION_NOT_FOUND',
      detail: 'Bhopal',
      offered: ['Bhopalpattnam', 'Bhopal Division'],
    });
    const { source } = build(runResdexSearch);

    await expect(source.fetchPage(request as never)).rejects.toThrow(
      /Naukri offered: Bhopalpattnam \| Bhopal Division/,
    );
  });

  it("should pass on Naukri's own reason for refusing a search", async () => {
    const { source } = build(
      jest.fn().mockResolvedValue({
        ok: false,
        error: 'SEARCH_DID_NOT_RUN',
        detail: 'Searching candidates with personal details is restricted',
      }),
    );

    await expect(source.fetchPage(request as never)).rejects.toThrow(
      /personal details is restricted/,
    );
  });

  it('should not blame the Active in value when the dropdown did not open', async () => {
    const failure = {
      ok: false,
      error: 'ACTIVE_IN_OPTION_NOT_FOUND',
      detail: 'All resumes',
    };
    const unopened = build(
      jest.fn().mockResolvedValue({ ...failure, offered: [] }),
    );
    const opened = build(
      jest.fn().mockResolvedValue({ ...failure, offered: ['6 months'] }),
    );

    await expect(unopened.source.fetchPage(request as never)).rejects.toThrow(
      /Retry once/,
    );
    await expect(opened.source.fetchPage(request as never)).rejects.toThrow(
      /no such option.*Naukri offered: 6 months/,
    );
  });
});

describe('NaukriSource with several accounts', () => {
  const build = (resolve: jest.Mock) => {
    const cached = new Map<string, unknown>();
    const select = jest.fn();
    const relogin = jest
      .fn()
      .mockResolvedValue({ outcome: 'FAILED', message: 'no' });
    const setPageSize = jest.fn().mockResolvedValue({
      ok: true,
      url: 'https://resdex.naukri.com/v3/search?sid=1&sidGroupId=tiles',
    });
    const source = new NaukriSource(
      {
        isEnabled: () => true,
        setPageSize,
        captureResdexPage: jest.fn().mockResolvedValue({
          ok: true,
          tuples: Array.from({ length: 160 }, () => ({})),
          totalResumes: 400,
          sid: '1',
          sidGroupId: 'tiles',
        }),
      } as never,
      { relogin } as never,
      {
        transformCandidatesBatch: async () => [
          { fullName: 'Asha', dataSource: 'resdex_naukri' },
        ],
      } as never,
      {
        get: async (key: string) => cached.get(key),
        set: async (key: string, value: unknown) => cached.set(key, value),
        setIfAbsent: async () => true,
        del: async (key: string) => cached.delete(key),
      } as never,
      { resolve, select } as never,
    );

    source.waitBetweenPages = async () => undefined;

    return { source, select, setPageSize, relogin };
  };
  const resolveAsked = () =>
    jest.fn(async ({ accountId }: { accountId?: string }) => ({
      outcome: 'RESOLVED',
      account: { id: accountId ?? 'chat-account' },
    }));
  const request = {
    entity: 'people',
    variant: 'resdex',
    query: { naukriAccountId: 'account-b' },
    context: {
      workspaceId: 'workspace',
      workspaceMemberId: 'member',
      threadId: 'thread',
    },
  };

  it('should read in the desktop of the account asked for and stamp its rows', async () => {
    const { source, setPageSize, select } = build(resolveAsked());
    const page = await source.fetchPage(request as never);

    expect(setPageSize.mock.calls[0][1]).toBe('workspace:member:account-b');
    expect(select).toHaveBeenCalledWith(
      expect.objectContaining({ accountId: 'account-b' }),
    );
    expect(page.normalized.rows[0].otherFields).toMatchObject({
      naukriAccountId: 'account-b',
    });
    expect(page.nextPageToken).toBe('2|tiles|account-b');
  });

  it('should resume in the account that ran the search after the chat moved on', async () => {
    const { source, setPageSize, select } = build(resolveAsked());

    await source.fetchPage({
      ...request,
      query: {},
      pageToken: '2|tiles|account-b',
    } as never);

    expect(setPageSize.mock.calls[0][0]).toMatchObject({
      tabUrlContains: 'tiles',
    });
    expect(setPageSize.mock.calls[0][1]).toBe('workspace:member:account-b');
    expect(select).not.toHaveBeenCalled();
  });

  it('should read nothing when several accounts are stored and none is chosen', async () => {
    const { source, setPageSize } = build(
      jest.fn().mockResolvedValue({
        outcome: 'AMBIGUOUS',
        message: 'Several Naukri logins are stored.',
      }),
    );

    await expect(
      source.fetchPage({ ...request, query: {} } as never),
    ).rejects.toThrow('Several Naukri logins');
    expect(setPageSize).not.toHaveBeenCalled();
  });

  it('should log back in with the account that was logged out', async () => {
    const { source, setPageSize, relogin } = build(resolveAsked());

    setPageSize.mockResolvedValue({ ok: false, error: 'NAUKRI_LOGGED_OUT' });

    await expect(source.fetchPage(request as never)).rejects.toThrow();
    expect(relogin).toHaveBeenCalledWith(
      expect.objectContaining({ naukriAccountId: 'account-b' }),
    );
  });
});

describe('NaukriSource raw page archive', () => {
  const context = {
    workspaceId: 'workspace',
    workspaceMemberId: 'member',
    projectId: 'project',
  };

  const buildSource = (browser: Record<string, unknown>) => {
    const steps: string[] = [];
    const archive = jest.fn(async (_input: unknown) => {
      steps.push('archive');

      return null;
    });
    const transformCandidatesBatch = jest.fn(async (..._args: unknown[]) => {
      steps.push('transform');

      return [];
    });
    const source = new NaukriSource(
      { isEnabled: () => true, ...browser } as never,
      {} as never,
      { transformCandidatesBatch } as never,
      {
        get: async () => undefined,
        set: async () => undefined,
        setIfAbsent: async () => true,
        del: async () => undefined,
      } as never,
      noStoredLogin as never,
      { archive } as never,
    );

    source.waitBetweenPages = async () => undefined;

    return { source, archive, steps, transformCandidatesBatch };
  };

  it('should archive the untouched Resdex tuples before converting them', async () => {
    const tuples = [
      { jsUserName: 'K.c.saini', activeDateMillis: 1262304000000 },
    ];
    const { source, archive, steps } = buildSource({
      setPageSize: jest.fn().mockResolvedValue({
        ok: true,
        url: 'https://resdex.naukri.com/v3/search?sid=1&sidGroupId=group-1',
      }),
      captureResdexPage: jest.fn().mockResolvedValue({
        ok: true,
        tuples,
        totalResumes: 1,
        sid: '1',
        sidGroupId: 'group-1',
      }),
    });

    await source.fetchPage({
      entity: 'people',
      variant: 'resdex',
      query: { url: 'sid=1' },
      context,
    } as never);

    expect(steps).toEqual(['archive', 'transform']);
    expect(archive.mock.calls[0][0]).toMatchObject({
      provider: 'naukri',
      endpoint: 'resdex-search',
      workspaceId: 'workspace',
      pageKey: 1,
      response: tuples,
    });
  });

  it.each([
    [true, 0, false],
    [false, 1, true],
  ])(
    'should store photos and the raw page only when sourcing (countOnly: %s)',
    async (countOnly, archivedPages, storeImages) => {
      const url =
        'https://resdex.naukri.com/v3/search?sid=1&sidGroupId=group-1';
      const { source, archive, transformCandidatesBatch } = buildSource({
        runResdexSearch: jest.fn().mockResolvedValue({
          ok: true,
          url,
          sid: '1',
          sidGroupId: 'group-1',
          totalResumes: 1,
        }),
        setPageSize: jest.fn().mockResolvedValue({ ok: true, url }),
        captureResdexPage: jest.fn().mockResolvedValue({
          ok: true,
          tuples: [{ jsUserName: 'Asha Verma' }],
          totalResumes: 1,
          sid: '1',
          sidGroupId: 'group-1',
        }),
      });

      await source
        .fetchPage({
          entity: 'people',
          variant: 'resdex',
          query: { resdex: { keywords: 'kiln', countOnly } },
          context,
        } as never)
        .catch((error: unknown) => {
          if (!(error instanceof SourcingLookOnlyResult)) {
            throw error;
          }
        });

      expect(archive).toHaveBeenCalledTimes(archivedPages);
      expect(transformCandidatesBatch.mock.calls[0][3]).toBe(storeImages);
    },
  );

  it('should archive a Hiring page even when its columns are not recognised', async () => {
    const rows = [{ 'Unknown column': 'value' }];
    const { source, archive, steps } = buildSource({
      setPageSize: jest.fn().mockResolvedValue({
        ok: true,
        url: 'https://hiring.naukri.com/hiring/123/applies',
      }),
      downloadHiringPage: jest.fn().mockResolvedValue({
        ok: true,
        rows,
        totalResumes: 1,
        url: 'https://hiring.naukri.com/hiring/123/applies',
      }),
    });

    await expect(
      source.fetchPage({
        entity: 'people',
        variant: 'hiring',
        query: { url: 'https://hiring.naukri.com/hiring/123/applies' },
        context,
      } as never),
    ).rejects.toThrow('no Name or Email column');

    expect(steps).toEqual(['archive']);
    expect(archive.mock.calls[0][0]).toMatchObject({
      endpoint: 'hiring-applies',
      response: rows,
    });
  });

  it('should archive the Hiring Others folder before converting it', async () => {
    const rows = [{ name: 'Asha Rao' }];
    const { source, archive, steps } = buildSource({
      captureHiringInbox: jest.fn().mockResolvedValue({
        ok: true,
        rows,
        totalResumes: 1,
        url: 'https://hiring.naukri.com/hiring/123/applies',
      }),
    });

    await source.fetchPage({
      entity: 'people',
      variant: 'hiring',
      query: {
        url: 'https://hiring.naukri.com/hiring/123/applies',
        folder: 'others',
      },
      context,
    } as never);

    expect(steps).toEqual(['archive', 'transform']);
    expect(archive.mock.calls[0][0]).toMatchObject({
      endpoint: 'hiring-folder/others',
      response: rows,
    });
  });
});
