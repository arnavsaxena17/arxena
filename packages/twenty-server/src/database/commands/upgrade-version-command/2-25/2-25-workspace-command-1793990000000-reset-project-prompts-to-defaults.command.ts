import { InjectDataSource } from '@nestjs/typeorm';
import { Command } from 'nest-commander';
import { DataSource } from 'typeorm';

import { ProvisionedWorkspaceCommandRunner } from 'src/database/commands/command-runners/provisioned-workspace.command-runner';
import { WorkspaceIteratorService } from 'src/database/commands/command-runners/workspace-iterator.service';
import { type RunOnWorkspaceArgs } from 'src/database/commands/command-runners/workspace.command-runner';
import { RegisteredWorkspaceCommand } from 'src/engine/core-modules/upgrade/decorators/registered-workspace-command.decorator';
import { PROJECT_PROMPTS_VERSION } from 'src/engine/core-modules/workspace-modifications/object-apis/data/prompts';
import { getWorkspaceSchemaName } from 'src/engine/workspace-datasource/utils/get-workspace-schema-name.util';

// Projects used to be seeded with a full copy of every default prompt, so a
// prompt improvement never reached an existing project. This clears those
// copies: a project with no overrides follows the defaults, and the version
// stamp records which default it is on. Hand-edited prompts are dropped, which
// is the chosen behaviour for this migration.
@RegisteredWorkspaceCommand('2.25.0', 1793990000000)
@Command({
  name: 'upgrade:2-25:reset-project-prompts-to-defaults',
  description:
    'Clear the copied default prompts from every project so it follows the current defaults, and stamp the prompt version',
})
export class ResetProjectPromptsToDefaultsCommand extends ProvisionedWorkspaceCommandRunner {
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

    const rows: Array<{ id: string; prompts: unknown }> =
      await this.coreDataSource.query(
        `SELECT id, prompts FROM "${schema}"."_project"
         WHERE "deletedAt" IS NULL`,
      );

    const pending = rows.filter(
      (row) =>
        row.prompts &&
        typeof row.prompts === 'object' &&
        !Array.isArray(row.prompts) &&
        Object.keys(row.prompts as Record<string, unknown>).length > 0,
    );

    this.logger.log(
      `${isDryRun ? '[DRY RUN] ' : ''}Resetting prompts on ${pending.length} of ${rows.length} project(s) in workspace ${workspaceId}`,
    );

    if (isDryRun || pending.length === 0) {
      return;
    }

    for (const row of pending) {
      await this.coreDataSource.query(
        `UPDATE "${schema}"."_project"
         SET "prompts" = '{}'::jsonb,
             "outreachConfig" = jsonb_set(
               COALESCE("outreachConfig", '{"v":1}'::jsonb),
               '{promptsVersion}',
               to_jsonb($2::int),
               true
             ),
             "updatedAt" = now()
         WHERE id = $1`,
        [row.id, PROJECT_PROMPTS_VERSION],
      );
    }
  }
}
