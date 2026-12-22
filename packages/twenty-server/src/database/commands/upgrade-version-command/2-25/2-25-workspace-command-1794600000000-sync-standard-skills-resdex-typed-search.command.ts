import { Command } from 'nest-commander';

import { ProvisionedWorkspaceCommandRunner } from 'src/database/commands/command-runners/provisioned-workspace.command-runner';
import { WorkspaceIteratorService } from 'src/database/commands/command-runners/workspace-iterator.service';
import { type RunOnWorkspaceArgs } from 'src/database/commands/command-runners/workspace.command-runner';
import { StandardSkillSyncService } from 'src/database/commands/upgrade-version-command/common/standard-skill-sync.service';
import { RegisteredWorkspaceCommand } from 'src/engine/core-modules/upgrade/decorators/registered-workspace-command.decorator';

// The sourcing skill now runs Resdex searches through query.resdex on
// run_sourcing_query (the server fills the form) instead of filling the form
// with the computer tool. Reruns the standard skill sync so existing
// workspaces get that content.
@RegisteredWorkspaceCommand('2.25.0', 1794600000000)
@Command({
  name: 'upgrade:2-25:sync-standard-skills-resdex-typed-search',
  description:
    'Refresh standard skills for the typed Resdex search (query.resdex)',
})
export class SyncStandardSkillsResdexTypedSearchCommand extends ProvisionedWorkspaceCommandRunner {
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
