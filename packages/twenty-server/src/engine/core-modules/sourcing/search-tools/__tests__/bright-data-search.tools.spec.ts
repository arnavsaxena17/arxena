import { BrightDataFilterError } from 'src/engine/core-modules/bright-data/services/bright-data-business-search.service';
import {
  brightDataReader,
  buildBrightDataSearchTools,
} from 'src/engine/core-modules/sourcing/search-tools/bright-data-search.tools';
import { runSearchTool } from 'src/engine/core-modules/sourcing/search-tools/run-search-tool.util';
import { SourcingQueryRefusedError } from 'src/engine/core-modules/sourcing/sources/sourcing-page.type';

const documents = Array.from({ length: 3 }, (_, index) => ({
  brightId: `b-${index}`,
  data: {
    name: `Person ${index}`,
    current_title: 'CEO',
    current_company_name: `Company ${index}`,
    url: `https://www.linkedin.com/in/person-${index}`,
  },
}));

const buildSource = (
  matched = 5000,
  variant: 'filters' | 'instant' = 'filters',
) => {
  const page = async () => ({
    reqId: 'r1',
    matched,
    coveragePercent: 100,
    mode: 'ludicrous',
    documents,
    costUsd: 0.006,
    fromCache: false,
  });
  const service = {
    isConfigured: () => true,
    search: jest.fn(page),
    searchFilters: jest.fn(page),
  };

  return { source: brightDataReader(service as never, { variant }), service };
};

const request = {
  entity: 'people' as const,
  query: { filters: { titles: ['ceo'], countryCodes: ['IN'] } },
  limit: 3,
  context: { workspaceId: 'workspace-1', projectId: 'project-1' },
};

describe('brightDataReader', () => {
  it('should send filters to searchFilters paged by offset', async () => {
    const { source, service } = buildSource();

    const page = await source.fetchPage({ ...request, pageToken: 100 });

    expect(service.searchFilters).toHaveBeenCalledWith(
      expect.objectContaining({
        entity: 'people',
        filters: request.query.filters,
        offset: 100,
        limit: 3,
        workspaceId: 'workspace-1',
      }),
    );
    expect(page.normalized.rows).toHaveLength(3);
    expect(page.normalized.source).toBe('bright_data');
    expect(page.providerTotal).toBe(5000);
    expect(page.nextPageToken).toBe(103);
    expect(page.costUsd).toBe(0.006);
  });

  it('should stop paging at the reachable cap', async () => {
    const { source } = buildSource(5000);

    const page = await source.fetchPage({ ...request, pageToken: 1098 });

    expect(page.nextPageToken).toBeUndefined();
  });

  it('should turn a filter error into a fixable refusal', async () => {
    const { source, service } = buildSource();

    service.searchFilters.mockRejectedValueOnce(
      new BrightDataFilterError('jobTitle Unrecognized key'),
    );

    await expect(
      source.fetchPage({
        ...request,
        query: { filters: { jobTitle: 'ceo' } },
      }),
    ).rejects.toBeInstanceOf(SourcingQueryRefusedError);
  });

  it('should run a literal as an instant lookup', async () => {
    const { source, service } = buildSource(1, 'instant');

    const page = await source.fetchPage({
      ...request,
      query: { text: 'stripe.com' },
      entity: 'company',
    });

    expect(service.search).toHaveBeenCalledWith(
      expect.objectContaining({ mode: 'instant', query: 'stripe.com' }),
    );
    expect(page.nextPageToken).toBeUndefined();
    expect(page.variant).toBe('instant');
  });
});

describe('search_bright_data_people input', () => {
  const run = async (parameters: Record<string, unknown>) => {
    const runQuery = jest.fn(
      async (_input: Record<string, unknown>) => ({ newRows: 1 }) as never,
    );
    const definition = buildBrightDataSearchTools({} as never)[0];
    const output = await runSearchTool({
      definition,
      parameters,
      context: { workspaceId: 'workspace-1', projectId: 'project-1' },
      sourcingService: { runQuery: runQuery as never },
    });

    return { output, runQuery };
  };

  it('should pass typed fields as filters and leave empty ones out', async () => {
    const { output, runQuery } = await run({
      titles: ['Plant Head'],
      cities: [],
      skills: null,
      want: 25,
    });

    expect(output.success).toBe(true);
    expect(runQuery).toHaveBeenCalledWith(
      expect.objectContaining({
        toolName: 'search_bright_data_people',
        query: { filters: { titles: ['Plant Head'] } },
        want: 25,
      }),
    );
  });

  it('should name the real fields when one is guessed', async () => {
    const { output, runQuery } = await run({ jobTitle: 'Plant Head' });

    expect(output.error).toContain('titles');
    expect(output.error).toContain('Nothing was fetched');
    expect(runQuery).not.toHaveBeenCalled();
  });

  it('should refuse exclusions that would be ignored', async () => {
    const { output } = await run({
      excludeTitleWords: ['assistant'],
      countryCodes: ['IN'],
    });

    expect(output.error).toContain('send titles');
  });

  it('should send only the id when resuming', async () => {
    const { runQuery } = await run({ resumeQueryId: 'query-1' });

    expect(runQuery.mock.calls[0][0]).toMatchObject({
      resumeQueryId: 'query-1',
    });
    expect(runQuery.mock.calls[0][0]).not.toHaveProperty('query');
  });
});
