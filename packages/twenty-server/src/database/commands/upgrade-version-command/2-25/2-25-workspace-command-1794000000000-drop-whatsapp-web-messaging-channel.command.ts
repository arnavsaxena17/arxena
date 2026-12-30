import { InjectDataSource } from '@nestjs/typeorm';
import { Command } from 'nest-commander';
import { DataSource } from 'typeorm';

import { ProvisionedWorkspaceCommandRunner } from 'src/database/commands/command-runners/provisioned-workspace.command-runner';
import { WorkspaceIteratorService } from 'src/database/commands/command-runners/workspace-iterator.service';
import { type RunOnWorkspaceArgs } from 'src/database/commands/command-runners/workspace.command-runner';
import { RegisteredWorkspaceCommand } from 'src/engine/core-modules/upgrade/decorators/registered-workspace-command.decorator';
import { WorkspaceCacheService } from 'src/engine/workspace-cache/services/workspace-cache.service';
import { getWorkspaceSchemaName } from 'src/engine/workspace-datasource/utils/get-workspace-schema-name.util';

// The Baileys, WhatsApp Web (ext-sock) and LinkedIn sock transports are gone,
// so their channel values must not stay selectable. Candidates still pointing
// at them are moved to the transport that replaced them.
const RETIRED_CHANNEL_REPLACEMENTS: Record<string, string> = {
  BAILEYS: 'WHATSAPP_UNIPILE',
  WHATSAPP_WEB: 'WHATSAPP_UNIPILE',
  LINKEDIN_SOCK: 'LINKEDIN_CONNECT',
  LINKEDIN: 'LINKEDIN_CONNECT',
  LINKEDIN_PREMIUM: 'LINKEDIN_CONNECT',
};

const RETIRED_CHANNEL_VALUES = Object.keys(RETIRED_CHANNEL_REPLACEMENTS);

@RegisteredWorkspaceCommand('2.25.0', 1794000000000)
@Command({
  name: 'upgrade:2-25:drop-whatsapp-web-messaging-channel',
  description:
    'Remove retired messaging channel options (BAILEYS, WHATSAPP_WEB, LINKEDIN_SOCK, LINKEDIN, LINKEDIN_PREMIUM) from candidate.messagingChannel and move affected candidates to the replacement channel',
})
export class DropWhatsappWebMessagingChannelCommand extends ProvisionedWorkspaceCommandRunner {
  constructor(
    protected readonly workspaceIteratorService: WorkspaceIteratorService,
    private readonly workspaceCacheService: WorkspaceCacheService,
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
           AND "isActive" = true`,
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
      (option) => !RETIRED_CHANNEL_VALUES.includes(option.value),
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
           WHERE "messagingChannel"::text = ANY($1) AND "deletedAt" IS NULL`,
          [RETIRED_CHANNEL_VALUES],
        )
      : [];

    this.logger.log(
      `${isDryRun ? '[DRY RUN] ' : ''}Removing ${removedCount} retired option(s) and moving ${affectedCandidates[0]?.count ?? 0} candidate(s) to their replacement channel in workspace ${workspaceId}`,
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
      for (const [retiredValue, replacementValue] of Object.entries(
        RETIRED_CHANNEL_REPLACEMENTS,
      )) {
        // No enum cast: older workspaces still store this column as text.
        await this.coreDataSource.query(
          `UPDATE "${schema}"."_candidate"
           SET "messagingChannel" = $2,
               "updatedAt" = now()
           WHERE "messagingChannel"::text = $1 AND "deletedAt" IS NULL`,
          [retiredValue, replacementValue],
        );
      }
    }

    if (removedCount > 0) {
      await this.workspaceCacheService.invalidateAndRecompute(workspaceId, [
        'flatFieldMetadataMaps',
      ]);
    }
  }
}
