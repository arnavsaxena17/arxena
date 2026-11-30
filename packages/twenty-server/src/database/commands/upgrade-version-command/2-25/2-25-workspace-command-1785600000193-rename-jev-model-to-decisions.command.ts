import { Command } from 'nest-commander';
import { type ObjectLiteral } from 'typeorm';
import { type QueryDeepPartialEntity } from 'typeorm/query-builder/QueryPartialEntity';

import { ProvisionedWorkspaceCommandRunner } from 'src/database/commands/command-runners/provisioned-workspace.command-runner';
import { WorkspaceIteratorService } from 'src/database/commands/command-runners/workspace-iterator.service';
import { type RunOnWorkspaceArgs } from 'src/database/commands/command-runners/workspace.command-runner';
import {
  patchDecisionModelOnAiColumns,
  patchDecisionModelOnSteps,
} from 'src/database/commands/upgrade-version-command/2-25/utils/patch-decision-model.util';
import { RegisteredWorkspaceCommand } from 'src/engine/core-modules/upgrade/decorators/registered-workspace-command.decorator';
import { GlobalWorkspaceOrmManager } from 'src/engine/twenty-orm/global-workspace-datasource/global-workspace-orm.manager';
import { buildSystemAuthContext } from 'src/engine/twenty-orm/utils/build-system-auth-context.util';

type WorkflowVersionRecord = ObjectLiteral & {
  id: string;
  steps: unknown;
};

type RecordWithOtherFields = ObjectLiteral & {
  id: string;
  otherFields: unknown;
};

// The decision engine used to be stored as a vendor model id (typesafe-ai/jev
// and friends). It is now the `decisions` pseudo id, which resolves to the
// instance's configured model at call time. Legacy ids still resolve, so this
// migration is a tidy-up rather than a hard cutover.
@RegisteredWorkspaceCommand('2.25.0', 1785600000193)
@Command({
  name: 'upgrade:2-25:rename-jev-model-to-decisions',
  description:
    'Rewrite stored AI filtering step and AI column model ids from jev to the decisions pseudo id',
})
export class RenameJevModelToDecisionsCommand extends ProvisionedWorkspaceCommandRunner {
  constructor(
    protected readonly workspaceIteratorService: WorkspaceIteratorService,
    private readonly globalWorkspaceOrmManager: GlobalWorkspaceOrmManager,
  ) {
    super(workspaceIteratorService);
  }

  override async runOnWorkspace({
    workspaceId,
    options,
  }: RunOnWorkspaceArgs): Promise<void> {
    const isDryRun = options.dryRun ?? false;
    const authContext = buildSystemAuthContext(workspaceId);

    await this.globalWorkspaceOrmManager.executeInWorkspaceContext(async () => {
      const patchedVersions = await this.patchWorkflowVersions(
        workspaceId,
        isDryRun,
      );
      const patchedCandidates = await this.patchRecords(
        workspaceId,
        'candidate',
        isDryRun,
      );
      const patchedCompanies = await this.patchRecords(
        workspaceId,
        'company',
        isDryRun,
      );

      const prefix = isDryRun ? '[DRY RUN] ' : '';

      this.logger.log(
        `${prefix}Rewrote jev model ids to decisions on ${patchedVersions} workflowVersion(s), ${patchedCandidates} candidate(s) and ${patchedCompanies} company(ies) for workspace ${workspaceId}`,
      );
    }, authContext);
  }

  private async patchWorkflowVersions(
    workspaceId: string,
    isDryRun: boolean,
  ): Promise<number> {
    const repository =
      await this.globalWorkspaceOrmManager.getRepository<WorkflowVersionRecord>(
        workspaceId,
        'workflowVersion',
        { shouldBypassPermissionChecks: true },
      );
    const versions = await repository.find();
    let patched = 0;

    for (const version of versions) {
      const result = patchDecisionModelOnSteps(version.steps);

      if (!result.changed) {
        continue;
      }

      patched += 1;

      if (isDryRun) {
        continue;
      }

      await repository.update(version.id, {
        steps: result.next,
      } as QueryDeepPartialEntity<WorkflowVersionRecord>);
    }

    return patched;
  }

  private async patchRecords(
    workspaceId: string,
    objectName: 'candidate' | 'company',
    isDryRun: boolean,
  ): Promise<number> {
    const repository =
      await this.globalWorkspaceOrmManager.getRepository<RecordWithOtherFields>(
        workspaceId,
        objectName,
        { shouldBypassPermissionChecks: true },
      );
    const records = await repository.find();
    let patched = 0;

    for (const record of records) {
      const result = patchDecisionModelOnAiColumns(record.otherFields);

      if (!result.changed) {
        continue;
      }

      patched += 1;

      if (isDryRun) {
        continue;
      }

      await repository.update(record.id, {
        otherFields: result.next,
      } as QueryDeepPartialEntity<RecordWithOtherFields>);
    }

    return patched;
  }
}
