import { Command } from 'nest-commander';

import { ProvisionedWorkspaceCommandRunner } from 'src/database/commands/command-runners/provisioned-workspace.command-runner';
import { WorkspaceIteratorService } from 'src/database/commands/command-runners/workspace-iterator.service';
import { type RunOnWorkspaceArgs } from 'src/database/commands/command-runners/workspace.command-runner';
import { RegisteredWorkspaceCommand } from 'src/engine/core-modules/upgrade/decorators/registered-workspace-command.decorator';
import { GlobalWorkspaceOrmManager } from 'src/engine/twenty-orm/global-workspace-datasource/global-workspace-orm.manager';
import { buildSystemAuthContext } from 'src/engine/twenty-orm/utils/build-system-auth-context.util';
import { getWorkspaceSchemaName } from 'src/engine/workspace-datasource/utils/get-workspace-schema-name.util';

// Saving to the CRM used to snake_case fitment keys (fitmentScore ->
// fitment_score). Those copies hold the score from the day the candidate was
// saved and showed up as a second, stale fitment column. Fitment keys are
// camelCase only now, so the snake_case copies are deleted, not converted.
const HAS_SNAKE_CASE_FITMENT_KEY = `jsonb_typeof("otherFields") = 'object'
  AND EXISTS (
    SELECT 1 FROM jsonb_object_keys("otherFields") AS key
    WHERE key LIKE 'fitment\\_%'
  )`;

@RegisteredWorkspaceCommand('2.25.0', 1797600000002)
@Command({
  name: 'upgrade:2-25:drop-snake-case-fitment-keys',
  description:
    'Delete snake_case fitment_* keys from candidate otherFields; fitment keys are camelCase only',
})
export class DropSnakeCaseFitmentKeysCommand extends ProvisionedWorkspaceCommandRunner {
  constructor(
    protected readonly workspaceIteratorService: WorkspaceIteratorService,
    private readonly globalWorkspaceOrmManager: GlobalWorkspaceOrmManager,
  ) {
    super(workspaceIteratorService);
  }

  override async runOnWorkspace({
    workspaceId,
    options,
  }: RunOnWorkspaceArgs): Promise<void> {
    const isDryRun = options.dryRun ?? false;
    const table = `"${getWorkspaceSchemaName(workspaceId)}"."_candidate"`;

    await this.globalWorkspaceOrmManager.executeInWorkspaceContext(async () => {
      const dataSource =
        await this.globalWorkspaceOrmManager.getGlobalWorkspaceDataSource();
      const query = (sql: string) =>
        dataSource.query(sql, [], undefined, {
          shouldBypassPermissionChecks: true,
        });

      if (isDryRun) {
        const [{ count }] = await query(
          `SELECT count(*)::int AS count FROM ${table} WHERE ${HAS_SNAKE_CASE_FITMENT_KEY}`,
        );

        this.logger.log(
          `[DRY RUN] Would drop snake_case fitment keys from ${count} candidate(s) in workspace ${workspaceId}`,
        );

        return;
      }

      const updated = await query(
        `UPDATE ${table}
          SET "otherFields" = (
            SELECT coalesce(jsonb_object_agg(key, value), '{}'::jsonb)
            FROM jsonb_each("otherFields")
            WHERE key NOT LIKE 'fitment\\_%'
          )
          WHERE ${HAS_SNAKE_CASE_FITMENT_KEY}
          RETURNING id`,
      );
      // Postgres UPDATE ... RETURNING comes back as [rows, affectedCount]
      const count = Array.isArray(updated?.[0])
        ? updated[0].length
        : Array.isArray(updated)
          ? updated.length
          : 0;

      this.logger.log(
        `Dropped snake_case fitment keys from ${count} candidate(s) in workspace ${workspaceId}`,
      );
    }, buildSystemAuthContext(workspaceId));
  }
}
