import { SaveNaukriProfileTool } from 'src/engine/core-modules/tool/tools/save-naukri-profile-tool/save-naukri-profile-tool';

const draft = (overrides: Record<string, unknown> = {}) => ({
  fullName: 'Asha Rao',
  jobTitle: 'Plant Manager',
  jobCompanyName: 'Acme Foods',
  linkedinUrl: '',
  emailAddress: 'asha@example.com',
  dataSource: 'resdex_naukri',
  uniqueStringKey: 'resdex:1',
  phoneNumber: '+919876543210',
  profileUrl: 'https://resdex.naukri.com/v3/preview?uniqId=abc',
  experience: [{ title: { name: 'Plant Manager' } }],
  education: [],
  ...overrides,
});

const buildTool = ({
  transformCandidatesBatch = jest.fn().mockResolvedValue([draft()]),
  writePeople = jest.fn().mockResolvedValue({
    resultSetId: 'r1',
    written: 1,
    total: 1,
    newRows: 1,
    alreadyOnTab: 0,
    writtenRowIds: ['row-1'],
    createdRowIds: ['row-1'],
    summary: '1 new',
  }),
} = {}) =>
  new SaveNaukriProfileTool(
    { transformCandidatesBatch } as never,
    { writePeople } as never,
  );

const context = { workspaceId: 'ws-1', projectId: 'proj-1' };

describe('SaveNaukriProfileTool', () => {
  it('should transform with the chosen Naukri source and write to the People tab', async () => {
    const transformCandidatesBatch = jest.fn().mockResolvedValue([draft()]);
    const writePeople = jest.fn().mockResolvedValue({
      resultSetId: 'r1',
      written: 1,
      total: 1,
      newRows: 1,
      alreadyOnTab: 0,
      writtenRowIds: ['row-1'],
      createdRowIds: ['row-1'],
      summary: '1 new',
    });
    const tool = buildTool({ transformCandidatesBatch, writePeople });

    const output = await tool.execute(
      {
        dataSource: 'resdex_naukri',
        profiles: [{ jsUserName: 'Asha Rao' }],
      },
      context,
    );

    expect(transformCandidatesBatch).toHaveBeenCalledWith(
      [{ jsUserName: 'Asha Rao' }],
      'resdex_naukri',
      expect.objectContaining({ projectId: 'proj-1', jobName: 'Naukri' }),
    );
    expect(writePeople).toHaveBeenCalledWith(
      expect.objectContaining({
        projectId: 'proj-1',
        people: [
          expect.objectContaining({
            name: 'Asha Rao',
            title: 'Plant Manager',
            companyName: 'Acme Foods',
            email: 'asha@example.com',
            otherFields: expect.objectContaining({
              dataSource: 'resdex_naukri',
              phoneNumber: '+919876543210',
              profileUrl: 'https://resdex.naukri.com/v3/preview?uniqId=abc',
            }),
          }),
        ],
      }),
    );
    expect(output.success).toBe(true);
    expect(output.result).toMatchObject({
      newRows: 1,
      alreadyOnTab: 0,
      skipped: 0,
      transformed: 1,
    });
  });

  it('should count profiles the transformer could not name as skipped', async () => {
    const tool = buildTool({
      transformCandidatesBatch: jest
        .fn()
        .mockResolvedValue([draft(), draft({ fullName: '' })]),
    });

    const output = await tool.execute(
      { dataSource: 'hiring_naukri', profiles: [{}, {}] },
      context,
    );

    expect(output.success).toBe(true);
    expect(output.result).toMatchObject({ transformed: 1, skipped: 1 });
  });

  it('should fail when no profile transforms', async () => {
    const writePeople = jest.fn();
    const tool = buildTool({
      transformCandidatesBatch: jest.fn().mockResolvedValue([]),
      writePeople,
    });

    const output = await tool.execute(
      { dataSource: 'rms_naukri', profiles: [{ nope: true }] },
      context,
    );

    expect(output.success).toBe(false);
    expect(writePeople).not.toHaveBeenCalled();
  });

  it('should require a projectId', async () => {
    const tool = buildTool();

    const output = await tool.execute(
      { dataSource: 'resdex_naukri', profiles: [{}] },
      { workspaceId: 'ws-1' },
    );

    expect(output.success).toBe(false);
    expect(output.message).toContain('projectId');
  });

  it('should reject an unknown data source', async () => {
    const tool = buildTool();

    const output = await tool.execute(
      { dataSource: 'linkedin_search', profiles: [{}] },
      context,
    );

    expect(output.success).toBe(false);
  });
});

const writeResult = (newRows: number) => ({
  resultSetId: 'r1',
  written: newRows,
  total: newRows,
  newRows,
  alreadyOnTab: 0,
  writtenRowIds: [],
  createdRowIds: [],
  summary: `${newRows} new`,
});

const tuple = (uniqueId: string) => ({ jsUserName: uniqueId, uniqueId });

const resdexPage = (
  pageNo: number,
  uniqueIds: string[],
  overrides: Record<string, unknown> = {},
) => ({
  ok: true as const,
  pageNo,
  url: `https://resdex.naukri.com/v3/search?sid=1&pageNo=${pageNo}&resPerPage=160&sidGroupId=g1`,
  count: uniqueIds.length,
  totalResumes: 330,
  sid: '1',
  sidGroupId: 'g1',
  otherTabs: [],
  tuples: uniqueIds.map(tuple),
  ...overrides,
});

const buildOpenSearchTool = ({
  setPageSize = jest.fn().mockResolvedValue({
    ok: true,
    before: '40',
    after: '160',
    method: 'dropdown',
    listing: { count: 160, totalResumes: 330, sid: '1', sidGroupId: 'g1' },
    otherTabs: [],
  }),
  captureResdexPage = jest.fn(),
  writePeople = jest
    .fn()
    .mockImplementation(({ people }: { people: unknown[] }) =>
      Promise.resolve(writeResult(people.length)),
    ),
}: {
  setPageSize?: jest.Mock;
  captureResdexPage?: jest.Mock;
  writePeople?: jest.Mock;
} = {}) => {
  const transformCandidatesBatch = jest
    .fn()
    .mockImplementation((rows: Array<{ uniqueId: string }>) =>
      Promise.resolve(rows.map((row) => draft({ fullName: row.uniqueId }))),
    );
  const tool = new SaveNaukriProfileTool(
    { transformCandidatesBatch } as never,
    { writePeople } as never,
    undefined,
    undefined,
    {
      isEnabled: () => true,
      setPageSize,
      captureResdexPage,
    } as never,
  );

  tool.waitBetweenPages = () => Promise.resolve();

  return { tool, transformCandidatesBatch, writePeople, setPageSize };
};

describe('SaveNaukriProfileTool fromOpenSearch', () => {
  it('should set 160 per page, read every page and stop when the search is exhausted', async () => {
    const captureResdexPage = jest
      .fn()
      .mockResolvedValueOnce(resdexPage(1, ['a', 'b']))
      .mockResolvedValueOnce(resdexPage(2, ['c']))
      .mockResolvedValueOnce(resdexPage(3, ['d']));
    const { tool, setPageSize, writePeople } = buildOpenSearchTool({
      captureResdexPage,
    });

    const output = await tool.execute(
      { dataSource: 'resdex_naukri', fromOpenSearch: { pages: 'all' } },
      context,
    );

    expect(setPageSize).toHaveBeenCalledWith(
      { portal: 'resdex', size: 160, tabUrlContains: undefined },
      undefined,
    );
    expect(captureResdexPage).toHaveBeenNthCalledWith(
      1,
      { pageNo: 1, size: 160, tabUrlContains: undefined },
      undefined,
    );
    expect(captureResdexPage).toHaveBeenCalledTimes(3);
    expect(writePeople).toHaveBeenCalledTimes(3);
    expect(output.success).toBe(true);
    expect(output.result).toEqual(
      expect.objectContaining({
        pagesFetched: 3,
        nextPage: null,
        totalResumes: 330,
        received: 4,
        newRows: 4,
        pageSize: { before: '40', after: '160', method: 'dropdown' },
        judgeSkipped: 'judge unavailable',
      }),
    );
  });

  it('should read one page by default and return the next page to resume from', async () => {
    const captureResdexPage = jest.fn().mockResolvedValue(resdexPage(1, ['a']));
    const { tool } = buildOpenSearchTool({ captureResdexPage });

    const output = await tool.execute(
      { dataSource: 'resdex_naukri', fromOpenSearch: {} },
      context,
    );

    expect(captureResdexPage).toHaveBeenCalledTimes(1);
    expect(output.result).toEqual(
      expect.objectContaining({ pagesFetched: 1, nextPage: 2 }),
    );
  });

  it('should skip rows already read on an earlier page', async () => {
    const captureResdexPage = jest
      .fn()
      .mockResolvedValueOnce(resdexPage(1, ['a', 'b']))
      .mockResolvedValueOnce(resdexPage(2, ['b', 'c']));
    const { tool, transformCandidatesBatch } = buildOpenSearchTool({
      captureResdexPage,
    });

    await tool.execute(
      { dataSource: 'resdex_naukri', fromOpenSearch: { pages: 2 } },
      context,
    );

    expect(transformCandidatesBatch).toHaveBeenNthCalledWith(
      2,
      [tuple('c')],
      'resdex_naukri',
      expect.anything(),
    );
  });

  it('should stop when the open search changes between pages', async () => {
    const captureResdexPage = jest
      .fn()
      .mockResolvedValueOnce(resdexPage(1, ['a']))
      .mockResolvedValueOnce(resdexPage(2, ['b'], { sidGroupId: 'other' }));
    const { tool, writePeople } = buildOpenSearchTool({ captureResdexPage });

    const output = await tool.execute(
      { dataSource: 'resdex_naukri', fromOpenSearch: { pages: 3 } },
      context,
    );

    expect(writePeople).toHaveBeenCalledTimes(1);
    expect(output.result).toEqual(
      expect.objectContaining({
        pagesFetched: 1,
        nextPage: 2,
        stopReason: 'the open search changed while paging',
      }),
    );
  });

  it('should refuse to page at 40 when 160 per page could not be set', async () => {
    const captureResdexPage = jest.fn();
    const { tool } = buildOpenSearchTool({
      captureResdexPage,
      setPageSize: jest
        .fn()
        .mockResolvedValue({ ok: false, error: 'PAGE_SIZE_NOT_SET' }),
    });

    const output = await tool.execute(
      { dataSource: 'resdex_naukri', fromOpenSearch: { pages: 1 } },
      context,
    );

    expect(output.success).toBe(false);
    expect(output.error).toContain('PAGE_SIZE_NOT_SET');
    expect(captureResdexPage).not.toHaveBeenCalled();
  });

  it('should tell the agent to log in again when the Naukri session expired', async () => {
    const captureResdexPage = jest.fn();
    const { tool } = buildOpenSearchTool({
      captureResdexPage,
      setPageSize: jest
        .fn()
        .mockResolvedValue({ ok: false, error: 'NAUKRI_LOGGED_OUT' }),
    });

    const output = await tool.execute(
      { dataSource: 'resdex_naukri', fromOpenSearch: { pages: 1 } },
      context,
    );

    expect(output.success).toBe(false);
    expect(output.error).toContain('Log in again');
    expect(captureResdexPage).not.toHaveBeenCalled();
  });

  it('should reject fromOpenSearch for portals other than Resdex', async () => {
    const { tool } = buildOpenSearchTool();

    const output = await tool.execute(
      { dataSource: 'hiring_naukri', fromOpenSearch: { pages: 1 } },
      context,
    );

    expect(output.success).toBe(false);
  });

  it('should reject both profiles and fromOpenSearch together', async () => {
    const { tool } = buildOpenSearchTool();

    const output = await tool.execute(
      {
        dataSource: 'resdex_naukri',
        profiles: [tuple('a')],
        fromOpenSearch: { pages: 1 },
      },
      context,
    );

    expect(output.success).toBe(false);
  });

  it('should warn when a raw batch has exactly 40 rows, the default page size', async () => {
    const ids = Array.from({ length: 40 }, (_, index) => `id-${index}`);
    const { tool } = buildOpenSearchTool();

    const output = await tool.execute(
      { dataSource: 'resdex_naukri', profiles: ids.map(tuple) },
      context,
    );

    expect(output.success).toBe(true);
    expect(output.result).toEqual(
      expect.objectContaining({ warning: expect.stringContaining('160') }),
    );
  });
});
