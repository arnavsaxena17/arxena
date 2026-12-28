import { Command } from 'nest-commander';

import { ProvisionedWorkspaceCommandRunner } from 'src/database/commands/command-runners/provisioned-workspace.command-runner';
import { WorkspaceIteratorService } from 'src/database/commands/command-runners/workspace-iterator.service';
import { type RunOnWorkspaceArgs } from 'src/database/commands/command-runners/workspace.command-runner';
import { StandardSkillSyncService } from 'src/database/commands/upgrade-version-command/common/standard-skill-sync.service';
import { RegisteredWorkspaceCommand } from 'src/engine/core-modules/upgrade/decorators/registered-workspace-command.decorator';
import { WorkspaceQueryService } from 'src/engine/core-modules/workspace-modifications/workspace-modifications.service';
import { RETIRED_CANDIDATE_CONVERSATION_STATUSES } from 'src/engine/workspace-manager/arxena-standard-metadata/constants/retired-candidate-conversation-statuses.constant';
import { ArxenaStandardApplicationService } from 'src/engine/workspace-manager/arxena-standard-metadata/services/arxena-standard-application.service';

// Folds the sixteen conversation statuses into eight and keeps what the old one
// said as the status note. The sync itself carries stored statuses over; this
// command also moves project prompts and standard skills to the new names.
@RegisteredWorkspaceCommand('2.25.0', 1798500000000)
@Command({
  name: 'upgrade:2-25:simplify-candidate-conversation-statuses',
  description:
    'Fold the candidate conversation statuses into eight and keep the detail as a note',
})
export class SimplifyCandidateConversationStatusesCommand extends ProvisionedWorkspaceCommandRunner {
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
      `${isDryRun ? '[DRY RUN] ' : ''}Simplifying candidate conversation statuses for workspace ${workspaceId}`,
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
