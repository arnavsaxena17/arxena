import { InjectDataSource } from '@nestjs/typeorm';

import { Command } from 'nest-commander';
import { DataSource } from 'typeorm';

import { ProvisionedWorkspaceCommandRunner } from 'src/database/commands/command-runners/provisioned-workspace.command-runner';
import { WorkspaceIteratorService } from 'src/database/commands/command-runners/workspace-iterator.service';
import { type RunOnWorkspaceArgs } from 'src/database/commands/command-runners/workspace.command-runner';
import { RegisteredWorkspaceCommand } from 'src/engine/core-modules/upgrade/decorators/registered-workspace-command.decorator';
import { getWorkspaceSchemaName } from 'src/engine/workspace-datasource/utils/get-workspace-schema-name.util';
import { ArxenaStandardApplicationService } from 'src/engine/workspace-manager/arxena-standard-metadata/services/arxena-standard-application.service';

// The sync itself splits the contacts, because any earlier upgrade command that
// syncs would otherwise drop primaryClientContactId before this one runs.
@RegisteredWorkspaceCommand('2.25.0', 1798300000000)
@Command({
  name: 'upgrade:2-25:one-client-contact-per-person-and-project',
  description:
    'Give each person one clientContact per project, mark the main one, and drop project.primaryClientContact',
})
export class OneClientContactPerPersonAndProjectCommand extends ProvisionedWorkspaceCommandRunner {
  constructor(
    @InjectDataSource()
    private readonly coreDataSource: DataSource,
    protected readonly workspaceIteratorService: WorkspaceIteratorService,
    private readonly arxenaStandardApplicationService: ArxenaStandardApplicationService,
  ) {
    super(workspaceIteratorService);
  }

  override async runOnWorkspace({
    workspaceId,
    options,
  }: RunOnWorkspaceArgs): Promise<void> {
    if (options.dryRun) {
      this.logger.log(
        `[DRY RUN] Would split client contacts by project for workspace ${workspaceId}`,
      );

      return;
    }

    await this.arxenaStandardApplicationService.synchronizeArxenaStandardApplicationOrThrow(
      { workspaceId },
    );

    const schema = getWorkspaceSchemaName(workspaceId);

    await this.coreDataSource.query(
      `DROP INDEX IF EXISTS "${schema}"."IDX_client_contact_person_company_unique"`,
    );
    await this.coreDataSource
      .query(
        `CREATE UNIQUE INDEX IF NOT EXISTS "IDX_client_contact_person_project_unique"
         ON "${schema}"."_clientContact" ("personId", "projectId")
         WHERE "deletedAt" IS NULL`,
      )
      .catch((error) => {
        this.logger.warn(
          `Could not create the clientContact person and project index for workspace ${workspaceId}: ${error instanceof Error ? error.message : String(error)}`,
        );
      });

    this.logger.log(
      `Split client contacts by project for workspace ${workspaceId}`,
    );
  }
}
