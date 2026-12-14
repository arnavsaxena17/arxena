import { InjectDataSource } from '@nestjs/typeorm';
import { Command } from 'nest-commander';
import { DataSource } from 'typeorm';

import { ProvisionedWorkspaceCommandRunner } from 'src/database/commands/command-runners/provisioned-workspace.command-runner';
import { WorkspaceIteratorService } from 'src/database/commands/command-runners/workspace-iterator.service';
import { type RunOnWorkspaceArgs } from 'src/database/commands/command-runners/workspace.command-runner';
import { RegisteredWorkspaceCommand } from 'src/engine/core-modules/upgrade/decorators/registered-workspace-command.decorator';
import { getWorkspaceSchemaName } from 'src/engine/workspace-datasource/utils/get-workspace-schema-name.util';

// The video interview stopped being a stage: it is a tool inside startChat.
// Projects that still list startVideoInterviewChat in chatFlowOrder would keep
// a stage the lane no longer runs, so the order is rewritten to drop it. The
// candidate flags are left alone: startVideoInterviewChatCompleted is still the
// signal that the video was submitted, and the lane reads it.
@RegisteredWorkspaceCommand('2.25.0', 1793980000000)
@Command({
  name: 'upgrade:2-25:fold-video-interview-stage',
  description:
    'Drop startVideoInterviewChat from project chatFlowOrder, since the video interview is now a tool inside startChat',
})
export class FoldVideoInterviewStageCommand extends ProvisionedWorkspaceCommandRunner {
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

    const rows: Array<{ id: string; chatFlowOrder: unknown }> =
      await this.coreDataSource.query(
        `SELECT id, "chatFlowOrder" FROM "${schema}"."_project"
         WHERE "deletedAt" IS NULL
           AND jsonb_typeof("chatFlowOrder") = 'array'
           AND "chatFlowOrder" ? 'startVideoInterviewChat'`,
      );

    this.logger.log(
      `${isDryRun ? '[DRY RUN] ' : ''}Folding the video interview stage on ${rows.length} project(s) in workspace ${workspaceId}`,
    );

    if (isDryRun || rows.length === 0) {
      return;
    }

    for (const row of rows) {
      const order = Array.isArray(row.chatFlowOrder)
        ? (row.chatFlowOrder as unknown[]).filter(
            (stage) => stage !== 'startVideoInterviewChat',
          )
        : [];

      // A project that only ran the video stage would be left with no stage at
      // all; startChat is the stage that now carries the link
      const nextOrder = order.length > 0 ? order : ['startChat'];

      await this.coreDataSource.query(
        `UPDATE "${schema}"."_project"
         SET "chatFlowOrder" = $2::jsonb,
             "updatedAt" = now()
         WHERE id = $1`,
        [row.id, JSON.stringify(nextOrder)],
      );
    }
  }
}
