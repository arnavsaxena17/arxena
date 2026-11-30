import { BrightDataFilterError } from 'src/engine/core-modules/bright-data/services/bright-data-business-search.service';
import { BrightDataSource } from 'src/engine/core-modules/sourcing/sources/bright-data.source';
import { SourcingQueryRefusedError } from 'src/engine/core-modules/sourcing/sources/sourcing-source.type';

const documents = Array.from({ length: 3 }, (_, index) => ({
  brightId: `b-${index}`,
  data: {
    name: `Person ${index}`,
    current_title: 'CEO',
    current_company_name: `Company ${index}`,
    url: `https://www.linkedin.com/in/person-${index}`,
  },
}));

const buildSource = (matched = 5000) => {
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

  return { source: new BrightDataSource(service as never), service };
};

const request = {
  entity: 'people' as const,
  query: { filters: { titles: ['ceo'], countryCodes: ['IN'] } },
  limit: 3,
  context: { workspaceId: 'workspace-1', projectId: 'project-1' },
};

describe('BrightDataSource', () => {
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
    const { source, service } = buildSource();

    const page = await source.fetchPage({
      ...request,
      query: { url: 'stripe.com' },
      entity: 'company',
    });

    expect(service.search).toHaveBeenCalledWith(
      expect.objectContaining({ mode: 'instant', query: 'stripe.com' }),
    );
    expect(page.nextPageToken).toBeUndefined();
    expect(page.variant).toBe('instant');
  });
});
