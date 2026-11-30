import { SerpSource } from 'src/engine/core-modules/sourcing/sources/serp.source';
import { SourcingQueryRefusedError } from 'src/engine/core-modules/sourcing/sources/sourcing-source.type';

const items = [
  {
    title: 'Asha Rao - Plant Head - Clariant | LinkedIn',
    url: 'https://in.linkedin.com/in/asha-rao',
    snippet: 'Plant Head at Clariant, Mumbai',
  },
  { title: 'Clariant careers', url: 'https://www.clariant.com/careers' },
  ...Array.from({ length: 8 }, (_, index) => ({
    title: `Other ${index}`,
    url: `https://example.com/${index}`,
  })),
];

const buildSource = () => {
  const service = {
    isConfigured: () => true,
    searchGoogle: jest.fn(async () => ({ searchUrl: 'u', items })),
  };

  return { source: new SerpSource(service as never), service };
};

const request = {
  entity: 'people' as const,
  query: { keywords: 'site:linkedin.com/in "plant head" Clariant' },
  limit: 10,
  context: { workspaceId: 'workspace-1', projectId: 'project-1' },
};

describe('SerpSource', () => {
  it('should keep only LinkedIn profile results as people', async () => {
    const { source, service } = buildSource();

    const page = await source.fetchPage(request);

    expect(service.searchGoogle).toHaveBeenCalledWith(request.query.keywords, {
      limit: 10,
      start: 0,
    });
    expect(page.normalized.rows).toHaveLength(1);
    expect(page.normalized.rows[0]).toEqual(
      expect.objectContaining({
        name: 'Asha Rao',
        title: 'Plant Head',
        companyName: 'Clariant',
        source: 'serp',
      }),
    );
    expect(page.nextPageToken).toBe(10);
  });

  it('should make company rows from sites and LinkedIn company pages', async () => {
    const { source } = buildSource();

    const page = await source.fetchPage({ ...request, entity: 'company' });

    expect(page.normalized.rows.map((row) => row.name)).toContain(
      'Clariant careers',
    );
  });

  it('should refuse a query without a search string', async () => {
    const { source } = buildSource();

    await expect(
      source.fetchPage({ ...request, query: {} }),
    ).rejects.toBeInstanceOf(SourcingQueryRefusedError);
  });
});
