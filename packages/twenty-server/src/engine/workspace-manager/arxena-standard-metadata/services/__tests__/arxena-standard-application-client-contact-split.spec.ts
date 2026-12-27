import { ArxenaStandardApplicationService } from 'src/engine/workspace-manager/arxena-standard-metadata/services/arxena-standard-application.service';

const syncWorkspace = async ({
  hasPrimaryContact,
}: {
  hasPrimaryContact: boolean;
}) => {
  const steps: Array<{ sql: string; parameters?: unknown[] }> = [];
  const query = jest.fn(async (sql: string, parameters?: unknown[]) => {
    if (sql.includes("'primaryClientContactId'")) {
      return hasPrimaryContact ? [{}] : [];
    }
    if (sql.includes('AS "clientContactId"')) {
      return [
        { id: 'project-1', clientContactId: 'contact-1' },
        { id: 'project-2', clientContactId: 'contact-1' },
      ];
    }
    if (sql.includes('WITH source')) {
      steps.push({ sql: 'put on project', parameters });

      return [{ id: `contact-of-${parameters?.[1]}` }];
    }
    if (sql.includes('DROP INDEX')) {
      steps.push({ sql: 'drop index' });
    }
    if (sql.includes('mainContactOfProjectId') && parameters) {
      steps.push({ sql: 'mark main', parameters });
    }

    return [];
  });
  const service = new ArxenaStandardApplicationService(
    { query } as never,
    { createArxenaStandardApplication: jest.fn() } as never,
    {
      syncMetadataFromManifest: jest.fn(async () => {
        steps.push({ sql: 'sync' });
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

describe('ArxenaStandardApplicationService client contacts per project', () => {
  it('should give every primary project its own contact row before the sync', async () => {
    expect(await syncWorkspace({ hasPrimaryContact: true })).toEqual([
      { sql: 'drop index' },
      { sql: 'put on project', parameters: ['contact-1', 'project-1'] },
      {
        sql: 'mark main',
        parameters: ['contact-of-project-1', 'project-1'],
      },
      { sql: 'put on project', parameters: ['contact-1', 'project-2'] },
      {
        sql: 'mark main',
        parameters: ['contact-of-project-2', 'project-2'],
      },
      { sql: 'sync' },
    ]);
  });

  it('should only sync once the old column is gone', async () => {
    expect(await syncWorkspace({ hasPrimaryContact: false })).toEqual([
      { sql: 'sync' },
    ]);
  });
});
