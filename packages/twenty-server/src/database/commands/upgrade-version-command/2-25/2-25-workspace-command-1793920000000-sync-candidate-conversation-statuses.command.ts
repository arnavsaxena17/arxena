import { Command } from 'nest-commander';
import { CANDIDATE_CONVERSATION_STATUS_VALUES } from 'twenty-shared/arx';

import { ProvisionedWorkspaceCommandRunner } from 'src/database/commands/command-runners/provisioned-workspace.command-runner';
import { WorkspaceIteratorService } from 'src/database/commands/command-runners/workspace-iterator.service';
import { type RunOnWorkspaceArgs } from 'src/database/commands/command-runners/workspace.command-runner';
import { RegisteredWorkspaceCommand } from 'src/engine/core-modules/upgrade/decorators/registered-workspace-command.decorator';
import { WorkspaceQueryService } from 'src/engine/core-modules/workspace-modifications/workspace-modifications.service';
import { RETIRED_CANDIDATE_CONVERSATION_STATUSES } from 'src/engine/workspace-manager/arxena-standard-metadata/constants/retired-candidate-conversation-statuses.constant';
import { ArxenaStandardApplicationService } from 'src/engine/workspace-manager/arxena-standard-metadata/services/arxena-standard-application.service';

const KNOWN_STATUSES = new Set<string>(CANDIDATE_CONVERSATION_STATUS_VALUES);

const toCurrentStatus = (status: string): string =>
  RETIRED_CANDIDATE_CONVERSATION_STATUSES[status]?.status ?? status;

// Adds the new candConversationStatus options (interview, recruiter-question,
// connect-later, wrong-contact, opted-out) and the clearer labels. No value is
// renamed. The option sync rebuilds the column's enum and keeps rows only for
// options whose IDs it can match; workspaces whose options were created with
// other IDs would lose them, so every status is read first and written back
// where the sync emptied it.
@RegisteredWorkspaceCommand('2.25.0', 1793920000000)
@Command({
  name: 'upgrade:2-25:sync-candidate-conversation-statuses',
  description:
    'Sync candidate conversation status options (new interview, recruiter-question and closed states) without losing existing values',
})
export class SyncCandidateConversationStatusesCommand extends ProvisionedWorkspaceCommandRunner {
  constructor(
    protected readonly workspaceIteratorService: WorkspaceIteratorService,
    private readonly arxenaStandardApplicationService: ArxenaStandardApplicationService,
    private readonly workspaceQueryService: WorkspaceQueryService,
  ) {
    super(workspaceIteratorService);
  }

  override async runOnWorkspace({
    workspaceId,
    options,
  }: RunOnWorkspaceArgs): Promise<void> {
    const isDryRun = options.dryRun ?? false;
    const schema = this.workspaceQueryService.getDataSourceSchema(workspaceId);

    const hasColumn = await this.workspaceQueryService.checkIfColumnExists(
      schema,
      '_candidate',
      'candConversationStatus',
      { silent: true },
    );

    const statusesBefore = hasColumn
      ? await this.readStatuses(schema, workspaceId)
      : new Map<string, string[]>();

    const unknownStatuses = [...statusesBefore.keys()].filter(
      (status) => !KNOWN_STATUSES.has(toCurrentStatus(status)),
    );

    if (unknownStatuses.length > 0) {
      // A workspace-specific option the shared list does not have would be
      // dropped by the sync. Stop rather than lose it.
      throw new Error(
        `Workspace ${workspaceId} has candConversationStatus values not in the shared list: ${unknownStatuses.join(', ')}. Add them to twenty-shared/arx/candidateConversationStatus.ts first.`,
      );
    }

    this.logger.log(
      `${isDryRun ? '[DRY RUN] ' : ''}Syncing candidate conversation statuses for workspace ${workspaceId} (${[...statusesBefore.values()].reduce((total, ids) => total + ids.length, 0)} candidate(s) with a status)`,
    );

    if (isDryRun) {
      return;
    }

    await this.arxenaStandardApplicationService.synchronizeArxenaStandardApplicationOrThrow(
      { workspaceId },
    );

    let restored = 0;

    for (const [status, candidateIds] of statusesBefore) {
      // TypeORM returns [rows, affectedCount] for a raw UPDATE
      const result = await this.workspaceQueryService.executeWorkspaceRawQuery<
        [unknown[], number] | null
      >(
        `UPDATE ${schema}."_candidate" SET "candConversationStatus" = $1
         WHERE id = ANY($2::uuid[]) AND "candConversationStatus" IS NULL`,
        // Statuses renamed since this command was written
        [toCurrentStatus(status), candidateIds],
        workspaceId,
      );

      restored += Array.isArray(result) ? Number(result[1] ?? 0) : 0;
    }

    if (restored > 0) {
      this.logger.warn(
        `Workspace ${workspaceId}: restored ${restored} candidate status(es) the option sync had emptied`,
      );
    }
  }

  private async readStatuses(
    schema: string,
    workspaceId: string,
  ): Promise<Map<string, string[]>> {
    const rows = ((await this.workspaceQueryService.executeWorkspaceRawQuery(
      `SELECT id, "candConversationStatus"::text AS status
       FROM ${schema}."_candidate" WHERE "candConversationStatus" IS NOT NULL`,
      [],
      workspaceId,
    )) ?? []) as Array<{ id: string; status: string }>;

    const idsByStatus = new Map<string, string[]>();

    for (const row of rows) {
      idsByStatus.set(row.status, [...(idsByStatus.get(row.status) ?? []), row.id]);
    }

    return idsByStatus;
  }
}
