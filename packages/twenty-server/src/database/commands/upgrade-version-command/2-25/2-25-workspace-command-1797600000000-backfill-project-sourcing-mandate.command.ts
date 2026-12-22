import { InjectDataSource } from '@nestjs/typeorm';

import { Command } from 'nest-commander';
import { parseSourcingMandate } from 'twenty-shared/arx';
import { DataSource } from 'typeorm';

import { ProvisionedWorkspaceCommandRunner } from 'src/database/commands/command-runners/provisioned-workspace.command-runner';
import { WorkspaceIteratorService } from 'src/database/commands/command-runners/workspace-iterator.service';
import { type RunOnWorkspaceArgs } from 'src/database/commands/command-runners/workspace.command-runner';
import { InjectCacheStorage } from 'src/engine/core-modules/cache-storage/decorators/cache-storage.decorator';
import { CacheStorageService } from 'src/engine/core-modules/cache-storage/services/cache-storage.service';
import { CacheStorageNamespace } from 'src/engine/core-modules/cache-storage/types/cache-storage-namespace.enum';
import {
  latestBriefForThread,
  type SourcingLedgerEvent,
} from 'src/engine/core-modules/outreach-command/utils/sourcing-ledger.util';
import { mandateFromBrief } from 'src/engine/core-modules/outreach-command/utils/sourcing-spec.util';
import { RegisteredWorkspaceCommand } from 'src/engine/core-modules/upgrade/decorators/registered-workspace-command.decorator';
import { getWorkspaceSchemaName } from 'src/engine/workspace-datasource/utils/get-workspace-schema-name.util';

// The requirement a project's tab is judged against moved from each thread's
// brief in the sourcing ledger onto project.outreachConfig.sourcingMandate.
// This copies the latest brief's requirement onto every project that has a
// ledger and no mandate yet. A ledger that Redis no longer holds is skipped:
// the readers fall back to the brief, and the next brief written saves one.
@RegisteredWorkspaceCommand('2.25.0', 1797600000000)
@Command({
  name: 'upgrade:2-25:backfill-project-sourcing-mandate',
  description:
    "Copy each project's latest sourcing brief requirement onto outreachConfig.sourcingMandate",
})
export class BackfillProjectSourcingMandateCommand extends ProvisionedWorkspaceCommandRunner {
  constructor(
    protected readonly workspaceIteratorService: WorkspaceIteratorService,
    @InjectDataSource()
    private readonly coreDataSource: DataSource,
    @InjectCacheStorage(CacheStorageNamespace.EngineOutreachCommand)
    private readonly cache: CacheStorageService,
  ) {
    super(workspaceIteratorService);
  }

  override async runOnWorkspace({
    workspaceId,
    options,
  }: RunOnWorkspaceArgs): Promise<void> {
    const isDryRun = options.dryRun ?? false;
    const schema = getWorkspaceSchemaName(workspaceId);

    const rows: Array<{ id: string; outreachConfig: unknown }> =
      await this.coreDataSource.query(
        `SELECT id, "outreachConfig" FROM "${schema}"."_project"
         WHERE "deletedAt" IS NULL`,
      );

    let backfilled = 0;

    for (const row of rows) {
      const existing =
        row.outreachConfig &&
        typeof row.outreachConfig === 'object' &&
        !Array.isArray(row.outreachConfig)
          ? (row.outreachConfig as Record<string, unknown>)
          : { v: 1 };

      if (parseSourcingMandate(existing.sourcingMandate) !== null) {
        continue;
      }

      const events = await this.cache.get<SourcingLedgerEvent[]>(
        `sourcing-ledger:${workspaceId}:${row.id}`,
      );
      const brief = Array.isArray(events)
        ? latestBriefForThread(events, undefined)
        : undefined;

      if (brief === undefined) {
        continue;
      }

      const mandate = parseSourcingMandate(
        mandateFromBrief(brief, {
          version: 1,
          ...(brief.threadId !== undefined && { threadId: brief.threadId }),
        }),
      );

      if (mandate === null) {
        continue;
      }

      backfilled += 1;

      if (isDryRun) {
        continue;
      }

      await this.coreDataSource.query(
        `UPDATE "${schema}"."_project"
         SET "outreachConfig" = $2::jsonb
         WHERE id = $1`,
        [
          row.id,
          JSON.stringify({
            ...existing,
            sourcingMandate: mandate,
            updatedAt: new Date().toISOString(),
          }),
        ],
      );
    }

    this.logger.log(
      `${isDryRun ? '[DRY RUN] ' : ''}Backfilled the sourcing mandate on ${backfilled} project(s) in workspace ${workspaceId}`,
    );
  }
}
