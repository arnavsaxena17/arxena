import { NaukriSource } from 'src/engine/core-modules/sourcing/sources/naukri.source';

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
        del: async (key: string) => cached.delete(key),
      } as never,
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
        del: async (key: string) => cached.delete(key),
      } as never,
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
          del: async () => undefined,
        } as never,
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
        del: async () => undefined,
      } as never,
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

  it('should return only the count for countOnly', async () => {
    const runResdexSearch = jest.fn().mockResolvedValue({
      ok: true,
      url,
      sid: '9',
      sidGroupId: 'plant-heads',
      totalResumes: 300,
      form: {},
      steps: [],
    });
    const { source, captureResdexPage } = build(runResdexSearch);

    await expect(
      source.fetchPage({
        ...request,
        query: { resdex: { ...request.query.resdex, countOnly: true } },
      } as never),
    ).rejects.toThrow(/matches 300 profiles/);
    expect(captureResdexPage).not.toHaveBeenCalled();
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

  it('should refuse a typed search on the hiring variant', async () => {
    const { source } = build(jest.fn());

    await expect(
      source.fetchPage({ ...request, variant: 'hiring' } as never),
    ).rejects.toThrow(/variant resdex/);
  });
});
