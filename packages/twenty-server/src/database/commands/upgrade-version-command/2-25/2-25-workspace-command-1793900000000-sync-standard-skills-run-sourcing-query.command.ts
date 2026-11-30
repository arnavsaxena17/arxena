import { Command } from 'nest-commander';

import { ProvisionedWorkspaceCommandRunner } from 'src/database/commands/command-runners/provisioned-workspace.command-runner';
import { WorkspaceIteratorService } from 'src/database/commands/command-runners/workspace-iterator.service';
import { type RunOnWorkspaceArgs } from 'src/database/commands/command-runners/workspace.command-runner';
import { StandardSkillSyncService } from 'src/database/commands/upgrade-version-command/common/standard-skill-sync.service';
import { RegisteredWorkspaceCommand } from 'src/engine/core-modules/upgrade/decorators/registered-workspace-command.decorator';

// The sourcing skills now search through run_sourcing_query (one tool for
// every database) instead of the per-source search tools, and Bright Data
// drops its estimate-then-fetch planner. Reruns the standard skill sync so
// existing workspaces get that content.
@RegisteredWorkspaceCommand('2.25.0', 1793900000000)
@Command({
  name: 'upgrade:2-25:sync-standard-skills-run-sourcing-query',
  description:
    'Refresh standard skills so sourcing searches go through run_sourcing_query',
})
export class SyncStandardSkillsRunSourcingQueryCommand extends ProvisionedWorkspaceCommandRunner {
  constructor(
    protected readonly workspaceIteratorService: WorkspaceIteratorService,
    private readonly standardSkillSyncService: StandardSkillSyncService,
  ) {
    super(workspaceIteratorService);
  }

  override async runOnWorkspace({
    workspaceId,
    options,
  }: RunOnWorkspaceArgs): Promise<void> {
    await this.standardSkillSyncService.syncWorkspace({
      workspaceId,
      isDryRun: options.dryRun ?? false,
    });
  }
}
