import { type LibrarySearchToolName } from 'src/engine/core-modules/arxena-tools/library/schemas';
import { buildLibrarySearchDefinition } from 'src/engine/core-modules/arxena-tools/utils/library-search-definition.util';
import { SourcingQueryRefusedError } from 'src/engine/core-modules/sourcing/sources/sourcing-page.type';

const linkedinPage = {
  items: [
    {
      id: 'member-1',
      name: 'Asha Rao',
      headline: 'CEO at Acme',
      public_profile_url: 'https://www.linkedin.com/in/asha-rao',
      current_positions: [{ role: 'CEO', company: 'Acme' }],
    },
  ],
  config: { params: { category: 'people' } },
  paging: { total_count: 1805 },
  cursor: 'next-cursor',
  resolvedNames: ['location "Pune" -> Pune, India'],
};

const harvestPage = {
  items: [
    {
      id: 'lead-1',
      name: 'Asha Rao',
      position: 'CEO',
      linkedinUrl: 'https://www.linkedin.com/in/asha-rao',
      currentPositions: [{ companyName: 'Acme', title: 'CEO' }],
    },
  ],
  costUsd: 0.004,
  paging: { nextPage: 2, totalElements: 412 },
  ignoredParameters: [],
};

const build = (
  name: LibrarySearchToolName,
  answer: { parsed: object; text?: string; isError?: boolean } = {
    parsed: linkedinPage,
  },
) => {
  const callHandler = jest.fn(
    async (_name: string, _args: Record<string, unknown>) => ({
      text: '',
      isError: false,
      ...answer,
    }),
  );

  return {
    definition: buildLibrarySearchDefinition(name, callHandler),
    callHandler,
  };
};

const request = {
  entity: 'people' as const,
  query: { filters: { keywords: 'ceo' } },
  limit: 25,
  context: { workspaceId: 'workspace-1', projectId: 'project-1' },
};

describe('buildLibrarySearchDefinition paging', () => {
  it('should read a LinkedIn page and continue from its cursor', async () => {
    const { definition, callHandler } = build('search_linkedin_classic_people');

    const page = await definition.reader.fetchPage(request);

    expect(callHandler).toHaveBeenLastCalledWith(
      'search_linkedin_classic_people',
      { keywords: 'ceo', limit: 25 },
    );
    expect(page.normalized.rows).toHaveLength(1);
    expect(page).toMatchObject({
      providerTotal: 1805,
      nextPageToken: 'next-cursor',
      variant: 'classic',
      resolvedNames: ['location "Pune" -> Pune, India'],
    });

    await definition.reader.fetchPage({ ...request, pageToken: 'next-cursor' });

    expect(callHandler).toHaveBeenLastCalledWith(
      'search_linkedin_classic_people',
      { cursor: 'next-cursor', limit: 25 },
    );
  });

  it('should keep the account the recruiter named on every page', async () => {
    const { definition, callHandler } = build('search_linkedin_classic_people');
    const built = definition.buildQuery({
      keywords: 'ceo',
      account_id: 'account-1',
    });

    expect(built).toEqual({
      query: { filters: { keywords: 'ceo' }, accountId: 'account-1' },
    });

    const { query } = built as { query: Record<string, unknown> };

    await definition.reader.fetchPage({ ...request, query });
    await definition.reader.fetchPage({
      ...request,
      query,
      pageToken: 'next-cursor',
    });

    expect(callHandler).toHaveBeenNthCalledWith(
      1,
      'search_linkedin_classic_people',
      { keywords: 'ceo', account_id: 'account-1', limit: 25 },
    );
    expect(callHandler).toHaveBeenNthCalledWith(
      2,
      'search_linkedin_classic_people',
      { cursor: 'next-cursor', account_id: 'account-1', limit: 25 },
    );
  });

  it('should page Harvest by number and report its cost', async () => {
    const { definition, callHandler } = build('search_harvest_leads', {
      parsed: harvestPage,
    });

    const page = await definition.reader.fetchPage({
      ...request,
      query: { filters: { currentJobTitles: ['CEO'] } },
      pageToken: 3,
    });

    expect(callHandler).toHaveBeenCalledWith('search_harvest_leads', {
      currentJobTitles: ['CEO'],
      page: 3,
      limit: 25,
    });
    expect(page.normalized.source).toBe('harvest');
    expect(page.normalized.rows).toHaveLength(1);
    expect(page).toMatchObject({
      providerTotal: 412,
      nextPageToken: 2,
      costUsd: 0.004,
    });
  });

  it('should turn a 400 into a refusal and leave other failures alone', async () => {
    const refused = build('search_linkedin_classic_people', {
      parsed: {},
      isError: true,
      text: 'Error: REST API call to /linkedin-search/x failed: 400 {"message":"No recruiter seat"}',
    });

    await expect(refused.definition.reader.fetchPage(request)).rejects.toThrow(
      new SourcingQueryRefusedError('No recruiter seat'),
    );

    const failed = build('search_linkedin_classic_people', {
      parsed: {},
      isError: true,
      text: 'Error: REST API call to /linkedin-search/x failed: 500 boom',
    });

    await expect(
      failed.definition.reader.fetchPage(request),
    ).rejects.not.toBeInstanceOf(SourcingQueryRefusedError);
  });
});

describe('buildLibrarySearchDefinition queries', () => {
  const buildQuery = (
    name: LibrarySearchToolName,
    fields: Record<string, unknown>,
  ) => build(name).definition.buildQuery(fields);

  it('should send a pasted url to the tool it belongs to', () => {
    const url =
      'https://www.linkedin.com/sales/search/people?query=(keywords:ceo)';

    expect(
      buildQuery('search_linkedin_sales_navigator_people', { url }),
    ).toEqual({ query: { url: expect.stringContaining('/sales/search') } });
    expect(buildQuery('search_linkedin_classic_people', { url })).toEqual({
      refusal: expect.stringContaining(
        'search_linkedin_sales_navigator_people',
      ),
    });
    expect(
      buildQuery('search_linkedin_sales_navigator_people', {
        url,
        keywords: 'ceo',
      }),
    ).toHaveProperty('refusal');
  });

  it('should look up Harvest ids by name and refuse an unknown one', () => {
    expect(
      buildQuery('search_harvest_leads', {
        functions: ['Operations'],
        seniority: ['director'],
        industries: ['Restaurants'],
      }),
    ).toEqual({
      query: {
        filters: {
          functionIds: ['18'],
          seniorityLevelIds: ['220'],
          industryIds: ['32'],
        },
      },
    });
    expect(
      buildQuery('search_harvest_leads', { industries: ['Space Mining'] }),
    ).toEqual({ refusal: expect.stringContaining('Space Mining') });
  });
});
