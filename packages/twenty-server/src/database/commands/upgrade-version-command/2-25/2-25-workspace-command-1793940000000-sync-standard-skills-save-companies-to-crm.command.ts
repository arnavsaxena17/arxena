import { Command } from 'nest-commander';

import { ProvisionedWorkspaceCommandRunner } from 'src/database/commands/command-runners/provisioned-workspace.command-runner';
import { WorkspaceIteratorService } from 'src/database/commands/command-runners/workspace-iterator.service';
import { type RunOnWorkspaceArgs } from 'src/database/commands/command-runners/workspace.command-runner';
import { StandardSkillSyncService } from 'src/database/commands/upgrade-version-command/common/standard-skill-sync.service';
import { RegisteredWorkspaceCommand } from 'src/engine/core-modules/upgrade/decorators/registered-workspace-command.decorator';

// save_outreach_targets_to_crm was split: companies save with
// save_companies_to_crm, people with upload_profiles. Reruns the standard skill
// sync so existing workspaces get the updated sourcing and outreach skills.
@RegisteredWorkspaceCommand('2.25.0', 1793940000000)
@Command({
  name: 'upgrade:2-25:sync-standard-skills-save-companies-to-crm',
  description:
    'Refresh sourcing and outreach skills for the save_companies_to_crm split',
})
export class SyncStandardSkillsSaveCompaniesToCrmCommand extends ProvisionedWorkspaceCommandRunner {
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
