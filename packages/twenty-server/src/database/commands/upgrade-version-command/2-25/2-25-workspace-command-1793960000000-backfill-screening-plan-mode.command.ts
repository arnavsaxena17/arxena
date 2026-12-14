import { InjectDataSource } from '@nestjs/typeorm';
import { Command } from 'nest-commander';
import { DataSource } from 'typeorm';

import { ProvisionedWorkspaceCommandRunner } from 'src/database/commands/command-runners/provisioned-workspace.command-runner';
import { WorkspaceIteratorService } from 'src/database/commands/command-runners/workspace-iterator.service';
import { type RunOnWorkspaceArgs } from 'src/database/commands/command-runners/workspace.command-runner';
import { RegisteredWorkspaceCommand } from 'src/engine/core-modules/upgrade/decorators/registered-workspace-command.decorator';
import { getWorkspaceSchemaName } from 'src/engine/workspace-datasource/utils/get-workspace-schema-name.util';

// Projects that already have chatQuestions keep asking exactly those questions
// until a recruiter opts into a generated plan. The screening plan lives in
// outreachConfig.screeningPlan; this only records the mode, so no column is
// added and no question text is touched.
@RegisteredWorkspaceCommand('2.25.0', 1793960000000)
@Command({
  name: 'upgrade:2-25:backfill-screening-plan-mode',
  description:
    'Record the static screening plan mode on projects that already have chat questions, so existing behaviour is unchanged',
})
export class BackfillScreeningPlanModeCommand extends ProvisionedWorkspaceCommandRunner {
  constructor(
    protected readonly workspaceIteratorService: WorkspaceIteratorService,
    @InjectDataSource()
    private readonly coreDataSource: DataSource,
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
         WHERE "deletedAt" IS NULL
           AND jsonb_typeof("chatQuestions") = 'array'
           AND jsonb_array_length("chatQuestions") > 0`,
      );

    const pending = rows.filter((row) => {
      const config =
        row.outreachConfig &&
        typeof row.outreachConfig === 'object' &&
        !Array.isArray(row.outreachConfig)
          ? (row.outreachConfig as Record<string, unknown>)
          : null;

      return !config?.screeningPlan;
    });

    this.logger.log(
      `${isDryRun ? '[DRY RUN] ' : ''}Backfilling screening plan mode on ${pending.length} project(s) in workspace ${workspaceId}`,
    );

    if (isDryRun || pending.length === 0) {
      return;
    }

    for (const row of pending) {
      const existing =
        row.outreachConfig &&
        typeof row.outreachConfig === 'object' &&
        !Array.isArray(row.outreachConfig)
          ? (row.outreachConfig as Record<string, unknown>)
          : { v: 1 };

      await this.coreDataSource.query(
        `UPDATE "${schema}"."_project"
         SET "outreachConfig" = $2::jsonb
         WHERE id = $1`,
        [
          row.id,
          JSON.stringify({
            ...existing,
            screeningPlanMode: 'static',
            updatedAt: new Date().toISOString(),
          }),
        ],
      );
    }
  }
}
