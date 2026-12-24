import { buildWebSearchTools } from 'src/engine/core-modules/sourcing/search-tools/web-search.tools';

const buildSource = (content: string) => {
  const service = {
    isStructuredAvailable: () => true,
    completeStructured: jest.fn(async () => ({
      content,
      inputTokens: 10,
      outputTokens: 10,
      costUsd: 0.01,
    })),
  };

  return { source: buildWebSearchTools(service as never)[0].reader, service };
};

const request = {
  entity: 'people' as const,
  query: { text: 'speakers at Nasscom Product Conclave 2026' },
  limit: 25,
  context: { workspaceId: 'workspace-1', projectId: 'project-1' },
};

describe('buildWebSearchTools', () => {
  it('should keep only entries a page names, with the page as evidence', async () => {
    const { source, service } = buildSource(
      JSON.stringify({
        entries: [
          {
            name: 'Asha Rao',
            title: 'CEO',
            company: 'Acme',
            sourceUrl: 'https://example.com/speakers',
          },
          { name: 'No Evidence', title: 'CTO' },
        ],
      }),
    );

    const page = await source.fetchPage(request);

    expect(service.completeStructured).toHaveBeenCalledWith(
      expect.objectContaining({
        user: expect.stringContaining('up to 20 people'),
      }),
    );
    expect(page.normalized.rows).toHaveLength(1);
    expect(page.normalized.rows[0].otherFields?.sourceUrl).toBe(
      'https://example.com/speakers',
    );
    expect(page.costUsd).toBe(0.01);
  });

  it('should return no rows for an answer that is not JSON', async () => {
    const { source } = buildSource('not json');

    const page = await source.fetchPage(request);

    expect(page.normalized.rows).toEqual([]);
  });
});
