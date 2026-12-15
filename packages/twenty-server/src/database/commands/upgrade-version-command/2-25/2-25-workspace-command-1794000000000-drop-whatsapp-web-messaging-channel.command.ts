import { InjectDataSource } from '@nestjs/typeorm';
import { Command } from 'nest-commander';
import { DataSource } from 'typeorm';

import { ProvisionedWorkspaceCommandRunner } from 'src/database/commands/command-runners/provisioned-workspace.command-runner';
import { WorkspaceIteratorService } from 'src/database/commands/command-runners/workspace-iterator.service';
import { type RunOnWorkspaceArgs } from 'src/database/commands/command-runners/workspace.command-runner';
import { RegisteredWorkspaceCommand } from 'src/engine/core-modules/upgrade/decorators/registered-workspace-command.decorator';
import { getWorkspaceSchemaName } from 'src/engine/workspace-datasource/utils/get-workspace-schema-name.util';

// The WhatsApp Web (ext-sock) transport is gone, so the channel value must not
// stay selectable. Candidates still pointing at it are moved to WhatsApp
// Unipile, which is the transport that actually exists.
@RegisteredWorkspaceCommand('2.25.0', 1794000000000)
@Command({
  name: 'upgrade:2-25:drop-whatsapp-web-messaging-channel',
  description:
    'Remove the WHATSAPP_WEB option from candidate.messagingChannel and move affected candidates to WHATSAPP_UNIPILE',
})
export class DropWhatsappWebMessagingChannelCommand extends ProvisionedWorkspaceCommandRunner {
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

    const fieldRows: Array<{ id: string; options: unknown }> =
      await this.coreDataSource.query(
        `SELECT id, options FROM core."fieldMetadata"
         WHERE "workspaceId" = $1
           AND "objectMetadataId" IN (
             SELECT id FROM core."objectMetadata"
             WHERE "workspaceId" = $1 AND "nameSingular" = 'candidate'
           )
           AND name = 'messagingChannel'
           AND "deletedAt" IS NULL`,
        [workspaceId],
      );

    const field = fieldRows[0];

    if (!field || !Array.isArray(field.options)) {
      this.logger.log(
        `${isDryRun ? '[DRY RUN] ' : ''}No candidate.messagingChannel field in workspace ${workspaceId}`,
      );

      return;
    }

    const remainingOptions = (field.options as Array<{ value: string }>).filter(
      (option) => option.value !== 'WHATSAPP_WEB',
    );

    const removedCount =
      (field.options as Array<unknown>).length - remainingOptions.length;

    const candidateTableExists = await this.coreDataSource.query(
      `SELECT 1 FROM information_schema.tables
       WHERE table_schema = $1 AND table_name = '_candidate'`,
      [schema],
    );

    const affectedCandidates: Array<{ count: string }> = candidateTableExists
      ? await this.coreDataSource.query(
          `SELECT count(*)::text AS count FROM "${schema}"."_candidate"
           WHERE "messagingChannel" = 'WHATSAPP_WEB' AND "deletedAt" IS NULL`,
        )
      : [];

    this.logger.log(
      `${isDryRun ? '[DRY RUN] ' : ''}Removing ${removedCount} WHATSAPP_WEB option(s) and moving ${affectedCandidates[0]?.count ?? 0} candidate(s) to WHATSAPP_UNIPILE in workspace ${workspaceId}`,
    );

    if (isDryRun) {
      return;
    }

    if (removedCount > 0) {
      await this.coreDataSource.query(
        `UPDATE core."fieldMetadata"
         SET options = $2::jsonb, "updatedAt" = now()
         WHERE id = $1`,
        [field.id, JSON.stringify(remainingOptions)],
      );
    }

    if (candidateTableExists) {
      await this.coreDataSource.query(
        `UPDATE "${schema}"."_candidate"
         SET "messagingChannel" = 'WHATSAPP_UNIPILE', "updatedAt" = now()
         WHERE "messagingChannel" = 'WHATSAPP_WEB' AND "deletedAt" IS NULL`,
      );
    }
  }
}
