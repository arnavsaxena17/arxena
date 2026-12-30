import { buildNaukriSearchTools } from 'src/engine/core-modules/sourcing/search-tools/naukri-search.tools';
import { runSearchTool } from 'src/engine/core-modules/sourcing/search-tools/run-search-tool.util';

const run = async (parameters: Record<string, unknown>) => {
  const runQuery = jest.fn().mockResolvedValue({});
  const [definition] = buildNaukriSearchTools({
    fetchPage: jest.fn(),
    isConfigured: () => true,
  } as never);
  const output = await runSearchTool({
    definition,
    parameters,
    context: { workspaceId: 'workspace', projectId: 'project' },
    sourcingService: { runQuery },
  });

  return { output, runQuery };
};

describe('search_naukri_resdex input', () => {
  it('should refuse a new search that does not say whether to save people', async () => {
    const { output, runQuery } = await run({ keywords: '"Acme"' });

    expect(output.success).toBe(false);
    expect(output.error).toMatch(/Set countOnly/);
    expect(runQuery).not.toHaveBeenCalled();
  });

  it.each([true, false])('should run with countOnly %s', async (countOnly) => {
    const { runQuery } = await run({ keywords: '"Acme"', countOnly });

    expect(runQuery).toHaveBeenCalledWith(
      expect.objectContaining({
        query: { resdex: { keywords: '"Acme"', countOnly } },
      }),
    );
  });

  it('should not ask for it when reading an open search or resuming', async () => {
    const open = await run({ openTab: 'sid=9' });
    const current = await run({});
    const resumed = await run({ resumeQueryId: 'query' });

    expect(open.runQuery).toHaveBeenCalledTimes(1);
    expect(current.runQuery).toHaveBeenCalledTimes(1);
    expect(resumed.runQuery).toHaveBeenCalledTimes(1);
  });
});
