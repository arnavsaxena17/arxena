import { Command } from 'nest-commander';

import { ProvisionedWorkspaceCommandRunner } from 'src/database/commands/command-runners/provisioned-workspace.command-runner';
import { WorkspaceIteratorService } from 'src/database/commands/command-runners/workspace-iterator.service';
import { type RunOnWorkspaceArgs } from 'src/database/commands/command-runners/workspace.command-runner';
import { RegisteredWorkspaceCommand } from 'src/engine/core-modules/upgrade/decorators/registered-workspace-command.decorator';
import { ArxenaStandardApplicationService } from 'src/engine/workspace-manager/arxena-standard-metadata/services/arxena-standard-application.service';

// The values are copied by the sync itself, because any earlier upgrade command
// that syncs would otherwise drop the columns before this one runs.
@RegisteredWorkspaceCommand('2.25.0', 1798200000000)
@Command({
  name: 'upgrade:2-25:fold-client-contact-switches-into-other-fields',
  description:
    'Move the clientContact permission booleans into otherFields and drop their columns',
})
export class FoldClientContactSwitchesIntoOtherFieldsCommand extends ProvisionedWorkspaceCommandRunner {
  constructor(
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
        `[DRY RUN] Would move the clientContact permission booleans into otherFields for workspace ${workspaceId}`,
      );

      return;
    }

    await this.arxenaStandardApplicationService.synchronizeArxenaStandardApplicationOrThrow(
      { workspaceId },
    );

    this.logger.log(
      `Moved the clientContact permission booleans into otherFields for workspace ${workspaceId}`,
    );
  }
}
