import { ArxenaStandardApplicationService } from 'src/engine/workspace-manager/arxena-standard-metadata/services/arxena-standard-application.service';

const syncWithColumns = async (columns: string[]) => {
  const steps: string[] = [];
  const query = jest.fn(async (sql: string) => {
    if (sql.includes('UPDATE') && sql.includes('"_clientContact"')) {
      steps.push(sql);
    }

    return sql.includes("table_name = '_clientContact'")
      ? columns.map((column) => ({ column_name: column }))
      : [];
  });
  const service = new ArxenaStandardApplicationService(
    { query } as never,
    { createArxenaStandardApplication: jest.fn() } as never,
    {
      syncMetadataFromManifest: jest.fn(async () => {
        steps.push('sync');
      }),
    } as never,
    { invalidateAndRecompute: jest.fn() } as never,
  );

  jest
    .spyOn(service as never, 'findArxenaFlatApplicationOrThrow' as never)
    .mockResolvedValue({ id: 'app' } as never);

  await service.synchronizeArxenaStandardApplicationOrThrow({
    workspaceId: '20202020-1c25-4d02-bf25-6aeccf7ea419',
  });

  return steps;
};

describe('ArxenaStandardApplicationService client contact switches', () => {
  it('should copy the switches into otherFields before the sync drops them', async () => {
    const steps = await syncWithColumns([
      'canViewShortlists',
      'canSeeEndClient',
    ]);

    expect(steps).toHaveLength(2);
    expect(steps[0]).toContain(
      `'canViewShortlists', "canViewShortlists", 'canSeeEndClient', "canSeeEndClient"`,
    );
    expect(steps[1]).toBe('sync');
  });

  it('should do nothing once the columns are gone', async () => {
    expect(await syncWithColumns([])).toEqual(['sync']);
  });
});
