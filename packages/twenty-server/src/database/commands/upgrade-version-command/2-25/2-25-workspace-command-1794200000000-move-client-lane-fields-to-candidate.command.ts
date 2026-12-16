import { Command } from 'nest-commander';

import { ProvisionedWorkspaceCommandRunner } from 'src/database/commands/command-runners/provisioned-workspace.command-runner';
import { WorkspaceIteratorService } from 'src/database/commands/command-runners/workspace-iterator.service';
import { type RunOnWorkspaceArgs } from 'src/database/commands/command-runners/workspace.command-runner';
import { RegisteredWorkspaceCommand } from 'src/engine/core-modules/upgrade/decorators/registered-workspace-command.decorator';
import { ArxenaStandardApplicationService } from 'src/engine/workspace-manager/arxena-standard-metadata/services/arxena-standard-application.service';

// The client lane used to keep sharedAt / clientFeedback / clientDecision on
// the optional Shortlist Presentation cvSent object. They now live on the
// candidate row, so the client lane works without that app installed.
@RegisteredWorkspaceCommand('2.25.0', 1794200000000)
@Command({
  name: 'upgrade:2-25:move-client-lane-fields-to-candidate',
  description:
    'Add candidate.sharedAt, candidate.clientFeedback and candidate.clientDecision so the client lane no longer needs the cvSent object',
})
export class MoveClientLaneFieldsToCandidateCommand extends ProvisionedWorkspaceCommandRunner {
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
    const isDryRun = options.dryRun ?? false;

    this.logger.log(
      `${isDryRun ? '[DRY RUN] ' : ''}Adding client lane fields to candidate for workspace ${workspaceId}`,
    );

    if (isDryRun) {
      return;
    }

    await this.arxenaStandardApplicationService.synchronizeArxenaStandardApplicationOrThrow(
      { workspaceId },
    );

    this.logger.log(
      `Added client lane fields to candidate for workspace ${workspaceId}`,
    );
  }
}
