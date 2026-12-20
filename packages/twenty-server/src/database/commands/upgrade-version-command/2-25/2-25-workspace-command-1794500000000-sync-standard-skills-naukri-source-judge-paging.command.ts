import { Command } from 'nest-commander';

import { ProvisionedWorkspaceCommandRunner } from 'src/database/commands/command-runners/provisioned-workspace.command-runner';
import { WorkspaceIteratorService } from 'src/database/commands/command-runners/workspace-iterator.service';
import { type RunOnWorkspaceArgs } from 'src/database/commands/command-runners/workspace.command-runner';
import { StandardSkillSyncService } from 'src/database/commands/upgrade-version-command/common/standard-skill-sync.service';
import { RegisteredWorkspaceCommand } from 'src/engine/core-modules/upgrade/decorators/registered-workspace-command.decorator';

// The sourcing skill now reads Naukri (Resdex and Hiring) through
// run_sourcing_query, pages by the judge instead of by row count, resumes saved
// queries by queryId, and saves and enriches passes in the background. Reruns
// the standard skill sync so existing workspaces get that content.
@RegisteredWorkspaceCommand('2.25.0', 1794500000000)
@Command({
  name: 'upgrade:2-25:sync-standard-skills-naukri-source-judge-paging',
  description:
    'Refresh standard skills for the Naukri source, judge-driven paging and enrichment of passes',
})
export class SyncStandardSkillsNaukriSourceJudgePagingCommand extends ProvisionedWorkspaceCommandRunner {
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
