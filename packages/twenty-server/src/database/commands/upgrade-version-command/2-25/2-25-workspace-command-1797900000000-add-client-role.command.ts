import { InjectDataSource } from '@nestjs/typeorm';
import { Command } from 'nest-commander';
import { isDefined } from 'twenty-shared/utils';
import { DataSource } from 'typeorm';

import { ProvisionedWorkspaceCommandRunner } from 'src/database/commands/command-runners/provisioned-workspace.command-runner';
import { WorkspaceIteratorService } from 'src/database/commands/command-runners/workspace-iterator.service';
import { type RunOnWorkspaceArgs } from 'src/database/commands/command-runners/workspace.command-runner';
import { ApplicationService } from 'src/engine/core-modules/application/application.service';
import { RegisteredWorkspaceCommand } from 'src/engine/core-modules/upgrade/decorators/registered-workspace-command.decorator';
import { UserRoleService } from 'src/engine/metadata-modules/user-role/user-role.service';
import { getWorkspaceSchemaName } from 'src/engine/workspace-datasource/utils/get-workspace-schema-name.util';
import { STANDARD_ROLE } from 'src/engine/workspace-manager/twenty-standard-application/constants/standard-role.constant';
import { computeTwentyStandardApplicationAllFlatEntityMaps } from 'src/engine/workspace-manager/twenty-standard-application/utils/twenty-standard-application-all-flat-entity-maps.constant';
import { WorkspaceMigrationValidateBuildAndRunService } from 'src/engine/workspace-manager/workspace-migration/services/workspace-migration-validate-build-and-run-service';

// Client logins used to get the workspace's default member role, which can
// read and edit every record. This adds the built-in Client role and moves
// them onto it. Admins are workspace owners and keep their role.
@RegisteredWorkspaceCommand('2.25.0', 1797900000000)
@Command({
  name: 'upgrade:2-25:add-client-role',
  description:
    'Add the built-in Client role and move existing client logins onto it',
})
export class AddClientRoleCommand extends ProvisionedWorkspaceCommandRunner {
  constructor(
    protected readonly workspaceIteratorService: WorkspaceIteratorService,
    private readonly applicationService: ApplicationService,
    private readonly workspaceMigrationValidateBuildAndRunService: WorkspaceMigrationValidateBuildAndRunService,
    private readonly userRoleService: UserRoleService,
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
    const prefix = isDryRun ? '[DRY RUN] ' : '';

    if (!(await this.findClientRoleId(workspaceId))) {
      this.logger.log(
        `${prefix}Adding the Client role to workspace ${workspaceId}`,
      );

      if (!isDryRun) {
        await this.createClientRole(workspaceId);
      }
    }

    // to_jsonb, because older workspaces have no typeWorkspaceMember column
    const clientLogins: Array<{ id: string }> = await this.coreDataSource.query(
      `SELECT uw.id
       FROM "${getWorkspaceSchemaName(workspaceId)}"."workspaceMember" wm
       JOIN core."userWorkspace" uw
         ON uw."userId" = wm."userId" AND uw."workspaceId" = $1
       WHERE wm."deletedAt" IS NULL AND uw."deletedAt" IS NULL
         AND to_jsonb(wm) ->> 'typeWorkspaceMember' = 'CLIENT_TYPE'
         AND NOT EXISTS (
           SELECT 1 FROM core."roleTarget" rt
           JOIN core."role" r ON r.id = rt."roleId"
           WHERE rt."userWorkspaceId" = uw.id
             AND r."universalIdentifier" IN ($2, $3)
         )`,
      [
        workspaceId,
        STANDARD_ROLE.admin.universalIdentifier,
        STANDARD_ROLE.client.universalIdentifier,
      ],
    );

    this.logger.log(
      `${prefix}Moving ${clientLogins.length} client login(s) to the Client role in workspace ${workspaceId}`,
    );

    if (isDryRun || clientLogins.length === 0) {
      return;
    }

    const clientRoleId = await this.findClientRoleId(workspaceId);

    if (!clientRoleId) {
      throw new Error(`Client role missing in workspace ${workspaceId}`);
    }

    await this.userRoleService.assignRoleToManyUserWorkspace({
      workspaceId,
      userWorkspaceIds: clientLogins.map((clientLogin) => clientLogin.id),
      roleId: clientRoleId,
    });
  }

  private async findClientRoleId(workspaceId: string): Promise<string | null> {
    const rows: Array<{ id: string }> = await this.coreDataSource.query(
      `SELECT id FROM core."role"
       WHERE "workspaceId" = $1 AND "universalIdentifier" = $2 LIMIT 1`,
      [workspaceId, STANDARD_ROLE.client.universalIdentifier],
    );

    return rows[0]?.id ?? null;
  }

  private async createClientRole(workspaceId: string): Promise<void> {
    const { twentyStandardFlatApplication } =
      await this.applicationService.findWorkspaceTwentyStandardAndCustomApplicationOrThrow(
        { workspaceId },
      );
    const { allFlatEntityMaps } =
      computeTwentyStandardApplicationAllFlatEntityMaps({
        now: new Date().toISOString(),
        workspaceId,
        twentyStandardApplicationId: twentyStandardFlatApplication.id,
      });
    const clientRole =
      allFlatEntityMaps.flatRoleMaps.byUniversalIdentifier[
        STANDARD_ROLE.client.universalIdentifier
      ];

    if (!isDefined(clientRole)) {
      throw new Error('Client role is missing from the standard application');
    }

    const result =
      await this.workspaceMigrationValidateBuildAndRunService.validateBuildAndRunLegacyWorkspaceMigration(
        {
          allFlatEntityOperationByMetadataName: {
            role: {
              flatEntityToCreate: [clientRole],
              flatEntityToDelete: [],
              flatEntityToUpdate: [],
            },
          },
          workspaceId,
          isSystemBuild: true,
          applicationUniversalIdentifier:
            twentyStandardFlatApplication.universalIdentifier,
        },
      );

    if (result.status === 'fail') {
      this.logger.error(
        `Failed to add the Client role:\n${JSON.stringify(result, null, 2)}`,
      );

      throw new Error(`Failed to add the Client role to ${workspaceId}`);
    }
  }
}
