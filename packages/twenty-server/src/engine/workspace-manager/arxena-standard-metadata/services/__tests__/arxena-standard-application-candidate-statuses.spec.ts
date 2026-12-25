import { CANDIDATE_CONVERSATION_STATUS_VALUES } from 'twenty-shared/arx';

import { RETIRED_CANDIDATE_CONVERSATION_STATUSES } from 'src/engine/workspace-manager/arxena-standard-metadata/constants/retired-candidate-conversation-statuses.constant';
import { ArxenaStandardApplicationService } from 'src/engine/workspace-manager/arxena-standard-metadata/services/arxena-standard-application.service';

const WORKSPACE_ID = '20202020-1c25-4d02-bf25-6aeccf7ea419';

const build = ({
  columns,
  hasRetiredOptions,
}: {
  columns: string[];
  hasRetiredOptions: boolean;
}) => {
  const steps: string[] = [];
  const query = jest.fn(async (sql: string, parameters?: unknown[]) => {
    if (sql.includes('information_schema.columns')) {
      const requested = (parameters?.[1] ?? []) as string[];

      return columns
        .filter((column) => requested.includes(column))
        .map((column) => ({
          column_name: column,
          udt_name: `_candidate_${column}_enum`,
        }));
    }

    if (sql.includes('pg_enum')) {
      return hasRetiredOptions ? [{}] : [];
    }

    if (sql.includes('jsonb_build_object')) {
      steps.push('stash');
    } else if (sql.includes("- 'previousConversationStatus'")) {
      steps.push('restore');
    }

    return [];
  });
  const syncMetadataFromManifest = jest.fn(async () => {
    steps.push('sync');
  });
  const service = new ArxenaStandardApplicationService(
    { query } as never,
    {
      createArxenaStandardApplication: jest.fn(),
      findByUniversalIdentifier: jest.fn(async () => ({ id: 'app' })),
    } as never,
    { syncMetadataFromManifest } as never,
    { invalidateAndRecompute: jest.fn() } as never,
  );

  jest
    .spyOn(service as never, 'findArxenaFlatApplicationOrThrow' as never)
    .mockResolvedValue({ id: 'app' } as never);

  return { service, steps, query, syncMetadataFromManifest };
};

describe('ArxenaStandardApplicationService candidate statuses', () => {
  it('should save the old statuses before the sync and restore them after', async () => {
    const { service, steps, query } = build({
      columns: ['status', 'candConversationStatus'],
      hasRetiredOptions: true,
    });

    await service.synchronizeArxenaStandardApplicationOrThrow({
      workspaceId: WORKSPACE_ID,
    });

    expect(steps).toEqual(['stash', 'sync', 'restore']);

    const stashSql = query.mock.calls.find(([sql]) =>
      sql.includes('jsonb_build_object'),
    )?.[0];

    expect(stashSql).toContain('previousPipelineStatus');
    expect(stashSql).toContain('previousConversationStatus');
  });

  it('should not restore when the sync fails, so the saved values survive', async () => {
    const { service, steps, syncMetadataFromManifest } = build({
      columns: ['status', 'candConversationStatus'],
      hasRetiredOptions: true,
    });

    syncMetadataFromManifest.mockRejectedValueOnce(new Error('sync failed'));

    await expect(
      service.synchronizeArxenaStandardApplicationOrThrow({
        workspaceId: WORKSPACE_ID,
      }),
    ).rejects.toThrow('sync failed');
    expect(steps).toEqual(['stash']);
  });

  it('should save nothing once a workspace is migrated', async () => {
    const { service, steps } = build({
      columns: ['candConversationStatus'],
      hasRetiredOptions: false,
    });

    await service.synchronizeArxenaStandardApplicationOrThrow({
      workspaceId: WORKSPACE_ID,
    });

    expect(steps).not.toContain('stash');
  });

  it('should map every retired status onto a current one', () => {
    for (const [retired, { status }] of Object.entries(
      RETIRED_CANDIDATE_CONVERSATION_STATUSES,
    )) {
      expect(CANDIDATE_CONVERSATION_STATUS_VALUES).toContain(status);
      expect(CANDIDATE_CONVERSATION_STATUS_VALUES).not.toContain(retired);
    }
  });
});
