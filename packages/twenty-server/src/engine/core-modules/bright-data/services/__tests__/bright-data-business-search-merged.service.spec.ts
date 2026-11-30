import {
  BrightDataBusinessSearchService,
  BrightDataFilterError,
} from 'src/engine/core-modules/bright-data/services/bright-data-business-search.service';

const doc = (id: string) => ({
  brightId: id,
  data: {
    name: `Person ${id}`,
    current_title: 'CFO',
    current_company_name: 'Acme',
    url: `https://www.linkedin.com/in/${id}`,
  },
});

const build = ({
  needsSemanticCheck = false,
}: { needsSemanticCheck?: boolean } = {}) => {
  const billing = {
    validateCreditsOrThrow: jest.fn(async () => undefined),
    billRecords: jest.fn(async () => ({ chargedUsd: 0 })),
  };
  const planner = {
    planShardFilters: jest.fn(async () => ({
      intentSummary: 'CFOs',
      relevanceCriteria: 'A CFO at a fintech',
      needsSemanticCheck,
      shards: [
        {
          key: 'a',
          priority: 1,
          filter: { titles: ['cfo'], cities: ['Pune'] },
        },
        {
          key: 'b',
          priority: 2,
          filter: { titles: ['cfo'], cities: ['Mumbai'] },
        },
      ],
    })),
  };
  const judge = {
    judge: jest.fn(async ({ rows }: { rows: Array<{ key: string }> }) => {
      const verdicts = new Map<string, { outcome: string }>();

      rows.forEach((row, index) =>
        verdicts.set(row.key, { outcome: index === 0 ? 'fail' : 'pass' }),
      );

      return verdicts;
    }),
  };
  const service = new BrightDataBusinessSearchService(
    undefined,
    undefined,
    undefined,
    billing as never,
    planner as never,
    judge as never,
  );
  const search = jest
    .spyOn(service, 'search')
    .mockImplementation(async (input) => ({
      reqId: 'r',
      matched: 2,
      coveragePercent: 100,
      mode: 'ludicrous',
      // Both slices return d2, so it is deduped
      documents:
        (input.query as unknown as string) === 'never'
          ? []
          : [doc(input.offset === 0 ? `d${Math.random()}` : 'x'), doc('d2')],
      costUsd: 0.004,
      fromCache: false,
    }));

  return { service, billing, planner, judge, search };
};

describe('BrightDataBusinessSearchService merged search', () => {
  it('should refuse an unknown filter before buying anything', async () => {
    const { service, search } = build();

    await expect(
      service.searchFilters({
        entity: 'people',
        filters: { jobTitle: 'cfo' },
        limit: 10,
      }),
    ).rejects.toBeInstanceOf(BrightDataFilterError);
    expect(search).not.toHaveBeenCalled();
  });

  it('should bill a fetched filter page to the workspace', async () => {
    const { service, billing } = build();

    await service.searchFilters({
      entity: 'people',
      filters: { titles: ['cfo'] },
      limit: 10,
      workspaceId: 'workspace-1',
    });

    expect(billing.billRecords).toHaveBeenCalledWith(
      expect.objectContaining({ workspaceId: 'workspace-1', recordCount: 2 }),
    );
  });

  it('should fetch every planned slice and drop duplicates across slices', async () => {
    const { service, search } = build();

    const result = await service.searchNaturalLanguage({
      workspaceId: 'workspace-1',
      entity: 'people',
      rawQuery: 'CFOs in Pune and Mumbai',
      maxBudgetUsd: 1,
      targetCount: 10,
    });

    expect(search).toHaveBeenCalledTimes(2);
    expect(result.documents).toHaveLength(3);
    expect(result.matched).toBe(4);
    expect(result.spentUsd).toBe(0.008);
  });

  it('should drop the rows the judge fails when the request needs it', async () => {
    const { service, judge } = build({ needsSemanticCheck: true });

    const result = await service.searchNaturalLanguage({
      workspaceId: 'workspace-1',
      entity: 'people',
      rawQuery: 'CFOs of fintechs',
      targetCount: 10,
    });

    expect(judge.judge).toHaveBeenCalledTimes(1);
    expect(result.documents).toHaveLength(result.fetchedDocuments.length - 1);
  });
});
