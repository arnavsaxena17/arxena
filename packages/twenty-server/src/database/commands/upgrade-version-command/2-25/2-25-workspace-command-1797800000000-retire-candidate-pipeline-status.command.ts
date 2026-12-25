import { Command } from 'nest-commander';

import { ProvisionedWorkspaceCommandRunner } from 'src/database/commands/command-runners/provisioned-workspace.command-runner';
import { WorkspaceIteratorService } from 'src/database/commands/command-runners/workspace-iterator.service';
import { type RunOnWorkspaceArgs } from 'src/database/commands/command-runners/workspace.command-runner';
import { StandardSkillSyncService } from 'src/database/commands/upgrade-version-command/common/standard-skill-sync.service';
import { RegisteredWorkspaceCommand } from 'src/engine/core-modules/upgrade/decorators/registered-workspace-command.decorator';
import { WorkspaceQueryService } from 'src/engine/core-modules/workspace-modifications/workspace-modifications.service';
import { RETIRED_CANDIDATE_CONVERSATION_STATUSES } from 'src/engine/workspace-manager/arxena-standard-metadata/constants/retired-candidate-conversation-statuses.constant';
import { ArxenaStandardApplicationService } from 'src/engine/workspace-manager/arxena-standard-metadata/services/arxena-standard-application.service';

// Drops candidate.status, merges the conversation statuses and adds
// rejectionReason. The sync itself carries stored statuses over; this command
// also moves project prompts and standard skills to the new names.
@RegisteredWorkspaceCommand('2.25.0', 1797800000000)
@Command({
  name: 'upgrade:2-25:retire-candidate-pipeline-status',
  description:
    'Drop the candidate pipeline status, merge conversation statuses and add the rejection reason',
})
export class RetireCandidatePipelineStatusCommand extends ProvisionedWorkspaceCommandRunner {
  constructor(
    protected readonly workspaceIteratorService: WorkspaceIteratorService,
    private readonly arxenaStandardApplicationService: ArxenaStandardApplicationService,
    private readonly standardSkillSyncService: StandardSkillSyncService,
    private readonly workspaceQueryService: WorkspaceQueryService,
  ) {
    super(workspaceIteratorService);
  }

  override async runOnWorkspace({
    workspaceId,
    options,
  }: RunOnWorkspaceArgs): Promise<void> {
    const isDryRun = options.dryRun ?? false;

    this.logger.log(
      `${isDryRun ? '[DRY RUN] ' : ''}Retiring the candidate pipeline status for workspace ${workspaceId}`,
    );

    if (!isDryRun) {
      await this.arxenaStandardApplicationService.synchronizeArxenaStandardApplicationOrThrow(
        { workspaceId },
      );
      await this.renameStatusesInProjectPrompts(workspaceId);
    }

    await this.standardSkillSyncService.syncWorkspace({
      workspaceId,
      isDryRun,
    });
  }

  private async renameStatusesInProjectPrompts(
    workspaceId: string,
  ): Promise<void> {
    const schema = this.workspaceQueryService.getDataSourceSchema(workspaceId);
    const hasPrompts = await this.workspaceQueryService.checkIfColumnExists(
      schema,
      '_project',
      'prompts',
      { silent: true },
    );

    if (!hasPrompts) {
      return;
    }

    for (const [retired, { status }] of Object.entries(
      RETIRED_CANDIDATE_CONVERSATION_STATUSES,
    )) {
      await this.workspaceQueryService.executeWorkspaceRawQuery(
        `UPDATE ${schema}."_project"
         SET prompts = replace(prompts::text, $1, $2)::jsonb
         WHERE strpos(prompts::text, $1) > 0`,
        [retired, status],
        workspaceId,
      );
    }
  }
}
