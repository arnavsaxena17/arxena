import { SearchBrightDataBusinessTool } from 'src/engine/core-modules/tool/tools/bright-data-business-search-tool/search-bright-data-business-tool';

const queryResult = (overrides: Record<string, unknown> = {}) => ({
  entity: 'people',
  source: 'bright_data',
  fetched: 25,
  newRows: 20,
  qualifiedNew: 12,
  costUsd: 0.05,
  advice: { next: 'stop', why: 'done' },
  ...overrides,
});

const buildTool = () => {
  const sourcingService = {
    runQuery: jest.fn(
      async (
        _request: Record<string, unknown>,
      ): Promise<Record<string, unknown>> => queryResult(),
    ),
  };
  const plannerService = {
    planShardFilters: jest.fn(async () => ({
      shards: [
        {
          key: 'b',
          priority: 2,
          filter: { titles: ['cfo'], cities: ['Pune'] },
        },
        {
          key: 'a',
          priority: 1,
          filter: { titles: ['cfo'], cities: ['Bengaluru'] },
        },
      ],
    })),
  };

  return {
    tool: new SearchBrightDataBusinessTool(
      sourcingService as never,
      plannerService as never,
      { isConfigured: () => true } as never,
    ),
    sourcingService,
    plannerService,
  };
};

const context = { workspaceId: 'workspace-1', projectId: 'project-1' };

describe('SearchBrightDataBusinessTool', () => {
  it('should refuse without a project', async () => {
    const { tool, sourcingService } = buildTool();

    const output = await tool.execute(
      { entity: 'people', query: 'CFOs in Bengaluru' },
      { workspaceId: 'workspace-1' },
    );

    expect(output.success).toBe(false);
    expect(sourcingService.runQuery).not.toHaveBeenCalled();
  });

  it('should run structured filters as one query', async () => {
    const { tool, sourcingService, plannerService } = buildTool();

    const output = await tool.execute(
      { entity: 'people', filters: { titles: ['cfo'] }, autoExecute: true },
      context,
    );

    expect(plannerService.planShardFilters).not.toHaveBeenCalled();
    expect(sourcingService.runQuery).toHaveBeenCalledWith(
      expect.objectContaining({
        toolName: 'search_bright_data_business',
        reader: expect.objectContaining({ variant: 'filters' }),
        entity: 'people',
        query: { filters: { titles: ['cfo'] } },
        context: expect.objectContaining({ projectId: 'project-1' }),
      }),
    );
    expect(output.result).toEqual(
      expect.objectContaining({ count: 20, qualifiedNew: 12, spentUsd: 0.05 }),
    );
  });

  it('should plan a sentence into slices and fetch them in priority order', async () => {
    const { tool, sourcingService } = buildTool();

    await tool.execute(
      {
        entity: 'people',
        query: 'CFOs in Bengaluru and Pune',
        autoExecute: true,
        maxBudgetUsd: 1,
        targetCount: 100,
      },
      context,
    );

    const calls = sourcingService.runQuery.mock.calls.map(
      ([request]) =>
        (request as { query: { filters: { cities: string[] } } }).query.filters
          .cities[0],
    );

    expect(calls).toEqual(['Bengaluru', 'Pune']);
  });

  it('should only probe when the caller has not confirmed a fetch', async () => {
    const { tool, sourcingService } = buildTool();

    await tool.execute(
      { entity: 'people', query: 'CFOs in Bengaluru and Pune' },
      context,
    );

    expect(sourcingService.runQuery).toHaveBeenCalledTimes(1);
    expect(sourcingService.runQuery).toHaveBeenCalledWith(
      expect.objectContaining({ want: 25 }),
    );
  });

  it('should page a slice while its advice is continue', async () => {
    const { tool, sourcingService } = buildTool();

    sourcingService.runQuery
      .mockResolvedValueOnce(
        queryResult({ cursor: 'next', advice: { next: 'continue' } }),
      )
      .mockResolvedValueOnce(queryResult());

    await tool.execute(
      {
        entity: 'people',
        filters: { titles: ['cfo'] },
        autoExecute: true,
        targetCount: 100,
      },
      context,
    );

    expect(sourcingService.runQuery).toHaveBeenCalledTimes(2);
    expect(sourcingService.runQuery.mock.calls[1][0]).toEqual(
      expect.objectContaining({ cursor: 'next' }),
    );
  });

  it('should send an instant lookup as the instant variant', async () => {
    const { tool, sourcingService } = buildTool();

    await tool.execute(
      { entity: 'company', mode: 'instant', query: 'stripe.com' },
      context,
    );

    expect(sourcingService.runQuery).toHaveBeenCalledWith(
      expect.objectContaining({
        reader: expect.objectContaining({ variant: 'instant' }),
        query: { text: 'stripe.com' },
      }),
    );
  });
});
