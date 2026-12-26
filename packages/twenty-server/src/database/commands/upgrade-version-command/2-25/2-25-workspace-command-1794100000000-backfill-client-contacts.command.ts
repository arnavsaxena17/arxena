import { InjectDataSource } from '@nestjs/typeorm';
import { Command } from 'nest-commander';
import { DataSource } from 'typeorm';

import { ProvisionedWorkspaceCommandRunner } from 'src/database/commands/command-runners/provisioned-workspace.command-runner';
import { WorkspaceIteratorService } from 'src/database/commands/command-runners/workspace-iterator.service';
import { type RunOnWorkspaceArgs } from 'src/database/commands/command-runners/workspace.command-runner';
import { RegisteredWorkspaceCommand } from 'src/engine/core-modules/upgrade/decorators/registered-workspace-command.decorator';
import { CLIENT_CONTACT_SWITCH_DEFAULTS } from 'src/engine/core-modules/client-agent/constants/client-contact-switch-defaults.constant';
import { getWorkspaceSchemaName } from 'src/engine/workspace-datasource/utils/get-workspace-schema-name.util';

// clientContact was dropped once and is back as a role record on Person. This
// backfills a contact row for every workspace member that is already typed as
// CLIENT_TYPE and has a matching person, so existing client-lane workspaces do
// not need to re-add their contacts by hand.
@RegisteredWorkspaceCommand('2.25.0', 1794100000000)
@Command({
  name: 'upgrade:2-25:backfill-client-contacts',
  description:
    'Backfill clientContact rows for CLIENT_TYPE workspace members and add the partial unique index on (personId, companyId)',
})
export class BackfillClientContactsCommand extends ProvisionedWorkspaceCommandRunner {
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

    const hasClientContactTable = await this.tableExists(schema, '_clientContact');

    if (!hasClientContactTable) {
      this.logger.log(
        `${isDryRun ? '[DRY RUN] ' : ''}Workspace ${workspaceId} has no _clientContact table; skipping`,
      );

      return;
    }

    const members: Array<{
      id: string;
      userId: string;
      userEmail: string | null;
      nameFirstName: string | null;
      nameLastName: string | null;
    }> = await this.coreDataSource.query(
      `SELECT id, "userId", "userEmail", "nameFirstName", "nameLastName"
       FROM "${schema}"."workspaceMember"
       WHERE "typeWorkspaceMember" = 'CLIENT_TYPE' AND "deletedAt" IS NULL`,
    );

    this.logger.log(
      `${isDryRun ? '[DRY RUN] ' : ''}Backfilling clientContact for ${members.length} CLIENT_TYPE member(s) in workspace ${workspaceId}`,
    );

    if (!isDryRun) {
      for (const member of members) {
        const existing: Array<{ id: string }> = await this.coreDataSource.query(
          `SELECT id FROM "${schema}"."_clientContact"
           WHERE "workspaceMemberId" = $1 AND "deletedAt" IS NULL LIMIT 1`,
          [member.id],
        );

        if (existing.length > 0) {
          continue;
        }

        const personRows: Array<{ id: string }> = await this.coreDataSource.query(
          `SELECT id FROM "${schema}".person
           WHERE "deletedAt" IS NULL
             AND (
               ($1::text IS NOT NULL AND lower("emailsPrimaryEmail") = lower($1))
               OR ($2::text IS NOT NULL AND lower("nameFirstName") = lower($2))
             )
           ORDER BY "createdAt" ASC LIMIT 1`,
          [member.userEmail, member.nameFirstName],
        );

        const personId = personRows[0]?.id ?? null;

        if (!personId) {
          continue;
        }

        await this.coreDataSource.query(
          `INSERT INTO "${schema}"."_clientContact"
             ("personId", "userId", "workspaceMemberId",
              "otherFields",
              "createdBySource", "updatedBySource")
           VALUES ($1, $2, $3, $4::jsonb, 'MANUAL', 'MANUAL')`,
          [
            personId,
            member.userId,
            member.id,
            JSON.stringify(CLIENT_CONTACT_SWITCH_DEFAULTS),
          ],
        );
      }
    }

    // A person can be a contact at two client companies without duplicate rows.
    await this.coreDataSource
      .query(
        `CREATE UNIQUE INDEX IF NOT EXISTS "IDX_client_contact_person_company_unique"
         ON "${schema}"."_clientContact" ("personId", "companyId")
         WHERE "deletedAt" IS NULL`,
      )
      .catch((error) => {
        this.logger.warn(
          `Could not create clientContact unique index for workspace ${workspaceId}: ${error instanceof Error ? error.message : String(error)}`,
        );
      });

    await this.coreDataSource
      .query(
        `CREATE INDEX IF NOT EXISTS "IDX_client_contact_company_id"
         ON "${schema}"."_clientContact" ("companyId")`,
      )
      .catch(() => undefined);

    await this.coreDataSource
      .query(
        `CREATE INDEX IF NOT EXISTS "IDX_client_contact_person_id"
         ON "${schema}"."_clientContact" ("personId")`,
      )
      .catch(() => undefined);
  }

  private async tableExists(
    schema: string,
    tableName: string,
  ): Promise<boolean> {
    const rows: Array<{ exists: boolean }> = await this.coreDataSource.query(
      `SELECT EXISTS (
         SELECT 1 FROM information_schema.tables
         WHERE table_schema = $1 AND table_name = $2
       ) AS exists`,
      [schema, tableName],
    );

    return rows[0]?.exists === true;
  }
}
