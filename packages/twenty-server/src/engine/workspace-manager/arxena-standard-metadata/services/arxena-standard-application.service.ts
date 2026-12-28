import { Injectable, Logger } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';

import { getFieldUniversalIdentifier } from 'twenty-shared/application';
import { CANDIDATE_CONVERSATION_STATUS_VALUES } from 'twenty-shared/arx';
import { isDefined } from 'twenty-shared/utils';
import { type DataSource } from 'typeorm';

import { putClientContactOnProject } from 'src/engine/workspace-manager/arxena-standard-metadata/utils/put-client-contact-on-project.util';
import { ApplicationManifestMigrationService } from 'src/engine/core-modules/application/application-manifest/application-manifest-migration.service';
import { ApplicationService } from 'src/engine/core-modules/application/application.service';
import { fromApplicationEntityToFlatApplication } from 'src/engine/core-modules/application/utils/from-application-entity-to-flat-application.util';
import { type FlatApplication } from 'src/engine/core-modules/application/types/flat-application.type';
import {
  ApplicationException,
  ApplicationExceptionCode,
} from 'src/engine/core-modules/application/application.exception';
import { CLIENT_CONTACT_SWITCH_DEFAULTS } from 'src/engine/core-modules/client-agent/constants/client-contact-switch-defaults.constant';
import { formatValidationErrors } from 'src/engine/core-modules/tool-provider/utils/format-validation-errors.util';
import { ALL_FLAT_ENTITY_MAPS_PROPERTIES } from 'src/engine/metadata-modules/flat-entity/constant/all-flat-entity-maps-properties.constant';
import { getWorkspaceSchemaName } from 'src/engine/workspace-datasource/utils/get-workspace-schema-name.util';
import { WorkspaceCacheService } from 'src/engine/workspace-cache/services/workspace-cache.service';
import {
  ARXENA_STANDARD_APPLICATION_UNIVERSAL_IDENTIFIER,
  CANDIDATE_ENRICHMENT_HOST_EXTENSION_FIELDS,
  CANDIDATE_ENRICHMENT_OBJECT_NAME_SINGULAR,
} from 'src/engine/workspace-manager/arxena-standard-metadata/constants/arxena-standard-application.constant';
import { RETIRED_CANDIDATE_CONVERSATION_STATUSES } from 'src/engine/workspace-manager/arxena-standard-metadata/constants/retired-candidate-conversation-statuses.constant';
import {
  buildArxenaStandardManifest,
  resolveObjectUniversalIdentifier,
} from 'src/engine/workspace-manager/arxena-standard-metadata/utils/build-arxena-standard-manifest.util';
import { WorkspaceMigrationBuilderException } from 'src/engine/workspace-manager/workspace-migration/exceptions/workspace-migration-builder-exception';

type ArxenaPendingFieldRename = {
  objectName: string;
  from: string;
  to: string;
  label: string;
};

// candidate and chatMessage kept the plural FK from the job→project rename
// while every other child of project is singular
const ARXENA_PENDING_FIELD_RENAMES: ArxenaPendingFieldRename[] = [
  {
    objectName: 'candidate',
    from: 'projects',
    to: 'project',
    label: 'Project',
  },
  {
    objectName: 'chatMessage',
    from: 'projects',
    to: 'project',
    label: 'Project',
  },
];

const MAIN_CONTACT_STASH_KEY = 'mainContactOfProjectId';

@Injectable()
export class ArxenaStandardApplicationService {
  private readonly logger = new Logger(ArxenaStandardApplicationService.name);

  constructor(
    @InjectDataSource()
    private readonly coreDataSource: DataSource,
    private readonly applicationService: ApplicationService,
    private readonly applicationManifestMigrationService: ApplicationManifestMigrationService,
    private readonly workspaceCacheService: WorkspaceCacheService,
  ) {}

  async synchronizeArxenaStandardApplicationOrThrow({
    workspaceId,
    isOrgChartEnabled,
  }: {
    workspaceId: string;
    isOrgChartEnabled?: boolean;
  }): Promise<void> {
    const syncStart = performance.now();

    await this.applicationService.createArxenaStandardApplication({
      workspaceId,
    });

    const arxenaFlatApplication = await this.findArxenaFlatApplicationOrThrow({
      workspaceId,
    });

    await this.applyPendingFieldRenames({
      workspaceId,
      applicationId: arxenaFlatApplication.id,
    });

    await this.healFieldUniversalIdentifiers({
      workspaceId,
      applicationId: arxenaFlatApplication.id,
    });

    const manifest = buildArxenaStandardManifest(isOrgChartEnabled);

    await this.stashRetiredCandidateStatuses(workspaceId);
    await this.foldClientContactSwitches(workspaceId);
    await this.splitContactsByPrimaryProject(workspaceId);

    try {
      await this.applicationManifestMigrationService.syncMetadataFromManifest({
        manifest,
        workspaceId,
        ownerFlatApplication: arxenaFlatApplication,
      });
    } catch (error) {
      if (error instanceof WorkspaceMigrationBuilderException) {
        this.logger.error(formatValidationErrors(error));
      }

      throw error;
    }

    await this.restoreStashedCandidateStatuses(workspaceId);
    await this.restoreMainClientContacts(workspaceId);

    this.logger.log(
      `Arxena standard application sync completed in ${(performance.now() - syncStart).toFixed(0)}ms`,
    );
  }

  // The sync drops candidate.status (the retired pipeline) and empties every
  // conversation status whose option is gone. Any upgrade command can be the
  // first to run it, so the old values are kept here, on the row itself: an
  // interrupted sync can then be repeated without losing them. A no-op once the
  // old column and options are gone.
  private async stashRetiredCandidateStatuses(
    workspaceId: string,
  ): Promise<void> {
    const schemaName = getWorkspaceSchemaName(workspaceId);
    const enumTypes = await this.findCandidateEnumTypes(schemaName, [
      'status',
      'candConversationStatus',
    ]);
    const hasPipelineStatus = enumTypes.has('status');
    const retiredOptions: unknown[] = await this.coreDataSource.query(
      `SELECT 1
       FROM pg_enum AS option
       INNER JOIN pg_type AS type ON type.oid = option.enumtypid
       INNER JOIN pg_namespace AS namespace ON namespace.oid = type.typnamespace
       WHERE namespace.nspname = $1 AND type.typname = $2
         AND option.enumlabel = ANY($3::text[])
       LIMIT 1`,
      [
        schemaName,
        enumTypes.get('candConversationStatus') ?? '',
        Object.keys(RETIRED_CANDIDATE_CONVERSATION_STATUSES),
      ],
    );

    const stashedValues = [
      ...(hasPipelineStatus
        ? [{ key: 'previousPipelineStatus', column: 'status' }]
        : []),
      ...(retiredOptions.length > 0
        ? [
            {
              key: 'previousConversationStatus',
              column: 'candConversationStatus',
            },
          ]
        : []),
    ];

    if (stashedValues.length === 0) {
      return;
    }

    await this.coreDataSource.query(
      `UPDATE "${schemaName}"."_candidate"
       SET "otherFields" =
         COALESCE(NULLIF("otherFields", 'null'::jsonb), '{}'::jsonb)
         || jsonb_strip_nulls(jsonb_build_object(${stashedValues
           .map(({ key, column }) => `'${key}', "${column}"::text`)
           .join(', ')}))
       WHERE ${stashedValues
         .map(({ column }) => `"${column}" IS NOT NULL`)
         .join(' OR ')}`,
    );
  }

  // The client contact permission switches used to be boolean columns, which the
  // sync drops. Copied here because any upgrade command can be the first to
  // sync. A key already in otherFields is newer, so it wins.
  private async foldClientContactSwitches(workspaceId: string): Promise<void> {
    const schemaName = getWorkspaceSchemaName(workspaceId);
    const columns: Array<{ column_name: string }> =
      await this.coreDataSource.query(
        `SELECT column_name
         FROM information_schema.columns
         WHERE table_schema = $1 AND table_name = '_clientContact'
           AND column_name = ANY($2::text[])`,
        [schemaName, Object.keys(CLIENT_CONTACT_SWITCH_DEFAULTS)],
      );

    if (columns.length === 0) {
      return;
    }

    await this.coreDataSource.query(
      `UPDATE "${schemaName}"."_clientContact"
       SET "otherFields" =
         jsonb_strip_nulls(jsonb_build_object(${columns
           .map(({ column_name: name }) => `'${name}', "${name}"`)
           .join(', ')}))
         || COALESCE(NULLIF("otherFields", 'null'::jsonb), '{}'::jsonb)`,
    );
  }

  // project.primaryClientContactId used to tie one contact row to many projects.
  // The sync drops it, so each of those projects first gets its own contact row.
  // isMain does not exist yet, so the mark waits in otherFields until it does.
  private async splitContactsByPrimaryProject(
    workspaceId: string,
  ): Promise<void> {
    const schemaName = getWorkspaceSchemaName(workspaceId);
    const columns: unknown[] = await this.coreDataSource.query(
      `SELECT 1
       FROM information_schema.columns
       WHERE table_schema = $1 AND table_name = '_project'
         AND column_name = 'primaryClientContactId'`,
      [schemaName],
    );

    if (columns.length === 0) {
      return;
    }

    // One row per person and company was the rule; now it is person and project
    await this.coreDataSource.query(
      `DROP INDEX IF EXISTS "${schemaName}"."IDX_client_contact_person_company_unique"`,
    );

    const projects: Array<{ id: string; clientContactId: string }> =
      await this.coreDataSource.query(
        `SELECT id, "primaryClientContactId" AS "clientContactId"
         FROM "${schemaName}"."_project"
         WHERE "primaryClientContactId" IS NOT NULL AND "deletedAt" IS NULL
         ORDER BY "createdAt", id`,
      );

    for (const project of projects) {
      const clientContactId = await putClientContactOnProject({
        runQuery: (sql, parameters) =>
          this.coreDataSource.query(sql, parameters),
        schema: schemaName,
        clientContactId: project.clientContactId,
        projectId: project.id,
      });

      // The mark names its project, so a copied row does not inherit it
      await this.coreDataSource.query(
        `UPDATE "${schemaName}"."_clientContact"
         SET "otherFields" =
           COALESCE(NULLIF("otherFields", 'null'::jsonb), '{}'::jsonb)
           || jsonb_build_object('${MAIN_CONTACT_STASH_KEY}', $2::text)
         WHERE id = $1`,
        [clientContactId, project.id],
      );
    }
  }

  private async restoreMainClientContacts(workspaceId: string): Promise<void> {
    const schemaName = getWorkspaceSchemaName(workspaceId);
    const columns: unknown[] = await this.coreDataSource.query(
      `SELECT 1
       FROM information_schema.columns
       WHERE table_schema = $1 AND table_name = '_clientContact'
         AND column_name = 'isMain'`,
      [schemaName],
    );

    if (columns.length === 0) {
      return;
    }

    await this.coreDataSource.query(
      `UPDATE "${schemaName}"."_clientContact"
       SET "isMain" = "isMain" IS TRUE
             OR "otherFields" ->> '${MAIN_CONTACT_STASH_KEY}' = "projectId"::text,
           "otherFields" = "otherFields" - '${MAIN_CONTACT_STASH_KEY}'
       WHERE jsonb_exists("otherFields", '${MAIN_CONTACT_STASH_KEY}')`,
    );
  }

  // Writes the stashed conversation statuses back under their current names.
  // previousPipelineStatus stays in otherFields: nothing replaces it.
  private async restoreStashedCandidateStatuses(
    workspaceId: string,
  ): Promise<void> {
    const schemaName = getWorkspaceSchemaName(workspaceId);
    const enumTypes = await this.findCandidateEnumTypes(schemaName, [
      'candConversationStatus',
    ]);
    const statusType = enumTypes.get('candConversationStatus');

    if (!isDefined(statusType)) {
      return;
    }

    // A status written since the stash is newer, so it is never overwritten
    await this.coreDataSource.query(
      `UPDATE "${schemaName}"."_candidate" AS candidate
       SET "candConversationStatus" = COALESCE(
             candidate."candConversationStatus",
             stash.status::"${schemaName}"."${statusType}"
           ),
           "rejectionReason" = CASE
             WHEN COALESCE(candidate."candConversationStatus"::text, stash.status) = 'CLOSED'
               THEN COALESCE(candidate."rejectionReason", stash.reason)
             ELSE candidate."rejectionReason"
           END,
           "candidateFlags" = CASE
             WHEN stash.note IS NOT NULL
               AND candidate."candConversationStatus" IS NULL
               AND candidate."candidateFlags" ->> 'statusNote' IS NULL
               THEN jsonb_set(
                 COALESCE(candidate."candidateFlags", '{}'::jsonb),
                 '{statusNote}',
                 to_jsonb(stash.note)
               )
             ELSE candidate."candidateFlags"
           END,
           "otherFields" = candidate."otherFields" - 'previousConversationStatus'
       FROM (
         SELECT id,
                COALESCE($1::jsonb -> previous ->> 'status', previous) AS status,
                $1::jsonb -> previous ->> 'rejectionReason' AS reason,
                $1::jsonb -> previous ->> 'note' AS note
         FROM (
           SELECT id, "otherFields" ->> 'previousConversationStatus' AS previous
           FROM "${schemaName}"."_candidate"
           WHERE "otherFields" ->> 'previousConversationStatus' IS NOT NULL
         ) AS stashed
       ) AS stash
       WHERE candidate.id = stash.id
         AND stash.status = ANY($2::text[])`,
      [
        JSON.stringify(RETIRED_CANDIDATE_CONVERSATION_STATUSES),
        [...CANDIDATE_CONVERSATION_STATUS_VALUES],
      ],
    );
  }

  private async findCandidateEnumTypes(
    schemaName: string,
    columnNames: string[],
  ): Promise<Map<string, string>> {
    const columns: Array<{ column_name: string; udt_name: string }> =
      await this.coreDataSource.query(
        `SELECT column_name, udt_name
         FROM information_schema.columns
         WHERE table_schema = $1 AND table_name = '_candidate'
           AND data_type = 'USER-DEFINED' AND column_name = ANY($2::text[])`,
        [schemaName, columnNames],
      );

    return new Map(
      columns.map((column) => [column.column_name, column.udt_name]),
    );
  }

  // Renaming a manifest field is not expressible as a manifest edit alone: the
  // sync matches by identifier, and the identifier is hashed from the name, so
  // a bare rename reads as "delete + create" and drops the column. Each entry
  // below moves the live row onto the new name (and its new identifier) before
  // the diff runs. Entries become no-ops once applied and can then be deleted.
  private async applyPendingFieldRenames({
    workspaceId,
    applicationId,
  }: {
    workspaceId: string;
    applicationId: string;
  }): Promise<void> {
    for (const rename of ARXENA_PENDING_FIELD_RENAMES) {
      const renamedRows: Array<{ id: string }> =
        await this.coreDataSource.query(
          `
          UPDATE core."fieldMetadata" AS field
          SET name = $4,
              label = $5,
              "universalIdentifier" = $6,
              settings = CASE
                WHEN field.settings ? 'joinColumnName'
                  THEN jsonb_set(field.settings, '{joinColumnName}', $7::jsonb)
                ELSE field.settings
              END
          FROM core."objectMetadata" AS object
          WHERE field."objectMetadataId" = object.id
            AND field."workspaceId" = $1
            AND field."applicationId" = $2
            AND object."nameSingular" = $3
            AND field.name = $8
          RETURNING field.id
        `,
          [
            workspaceId,
            applicationId,
            rename.objectName,
            rename.to,
            rename.label,
            getFieldUniversalIdentifier({
              applicationUniversalIdentifier:
                ARXENA_STANDARD_APPLICATION_UNIVERSAL_IDENTIFIER,
              objectUniversalIdentifier: resolveObjectUniversalIdentifier(
                rename.objectName,
              ),
              name: rename.to,
            }),
            JSON.stringify(`${rename.to}Id`),
            rename.from,
          ],
        );

      if (renamedRows.length === 0) {
        continue;
      }

      await this.renameRelationJoinColumn({ workspaceId, rename });

      this.logger.log(
        `Renamed ${rename.objectName}.${rename.from} → ${rename.to} for workspace ${workspaceId}`,
      );
    }
  }

  private async renameRelationJoinColumn({
    workspaceId,
    rename,
  }: {
    workspaceId: string;
    rename: ArxenaPendingFieldRename;
  }): Promise<void> {
    const schemaName = getWorkspaceSchemaName(workspaceId);
    const tableName = `_${rename.objectName}`;
    const fromColumnName = `${rename.from}Id`;
    const toColumnName = `${rename.to}Id`;

    const existingColumns: Array<{ column_name: string }> =
      await this.coreDataSource.query(
        `
          SELECT column_name
          FROM information_schema.columns
          WHERE table_schema = $1
            AND table_name = $2
            AND column_name = $3
        `,
        [schemaName, tableName, fromColumnName],
      );

    if (existingColumns.length === 0) {
      return;
    }

    await this.coreDataSource.query(
      `ALTER TABLE "${schemaName}"."${tableName}" RENAME COLUMN "${fromColumnName}" TO "${toColumnName}"`,
    );

    this.logger.log(
      `Renamed column ${schemaName}.${tableName}.${fromColumnName} → ${toColumnName}`,
    );
  }

  // Field universalIdentifiers are hashed from the field name, and the manifest
  // sync matches rows by identifier only. A field renamed by an earlier upgrade
  // therefore still carries the identifier hashed from its old name, which the
  // sync would read as "delete + create" and drop the column. Re-derive the
  // identifier from the live name before diffing so the rename is seen as an
  // update. Idempotent, and a no-op once every workspace has been healed.
  private async healFieldUniversalIdentifiers({
    workspaceId,
    applicationId,
  }: {
    workspaceId: string;
    applicationId: string;
  }): Promise<void> {
    const fieldRows: Array<{
      id: string;
      name: string;
      universalIdentifier: string | null;
      nameSingular: string;
      isOwnedByApplication: boolean;
    }> = await this.coreDataSource.query(
      `
        SELECT field.id,
               field.name,
               field."universalIdentifier",
               object."nameSingular",
               (field."applicationId" = $2) AS "isOwnedByApplication"
        FROM core."fieldMetadata" AS field
        INNER JOIN core."objectMetadata" AS object
          ON field."objectMetadataId" = object.id
        WHERE field."workspaceId" = $1
      `,
      [workspaceId, applicationId],
    );

    // Any identifier already present in the workspace is unavailable, including
    // ones on soft-deleted rows and rows owned by other applications
    const takenUniversalIdentifiers = new Set(
      fieldRows
        .map((fieldRow) => fieldRow.universalIdentifier)
        .filter(isDefined),
    );

    const updates = fieldRows.reduce<Array<{ id: string; next: string }>>(
      (accumulator, fieldRow) => {
        if (!fieldRow.isOwnedByApplication) {
          return accumulator;
        }

        const expectedUniversalIdentifier = getFieldUniversalIdentifier({
          applicationUniversalIdentifier:
            ARXENA_STANDARD_APPLICATION_UNIVERSAL_IDENTIFIER,
          objectUniversalIdentifier: resolveObjectUniversalIdentifier(
            fieldRow.nameSingular,
          ),
          name: fieldRow.name,
        });

        if (expectedUniversalIdentifier === fieldRow.universalIdentifier) {
          return accumulator;
        }

        if (takenUniversalIdentifiers.has(expectedUniversalIdentifier)) {
          this.logger.warn(
            `Cannot heal ${fieldRow.nameSingular}.${fieldRow.name} for workspace ${workspaceId}: ${expectedUniversalIdentifier} is already in use`,
          );

          return accumulator;
        }

        takenUniversalIdentifiers.add(expectedUniversalIdentifier);
        accumulator.push({
          id: fieldRow.id,
          next: expectedUniversalIdentifier,
        });

        return accumulator;
      },
      [],
    );

    if (updates.length === 0) {
      return;
    }

    for (const update of updates) {
      await this.coreDataSource.query(
        `
          UPDATE core."fieldMetadata"
          SET "universalIdentifier" = $1
          WHERE id = $2
            AND "workspaceId" = $3
        `,
        [update.next, update.id, workspaceId],
      );
    }

    this.logger.log(
      `Healed ${updates.length} field universalIdentifier(s) for workspace ${workspaceId}`,
    );

    await this.workspaceCacheService.invalidateAndRecompute(workspaceId, [
      'flatApplicationMaps',
      ...ALL_FLAT_ENTITY_MAPS_PROPERTIES,
    ]);
  }

  async transferCandidateEnrichmentOwnershipToArxenaStandard({
    workspaceId,
  }: {
    workspaceId: string;
  }): Promise<boolean> {
    const arxenaStandardApplication =
      await this.applicationService.findByUniversalIdentifier({
        universalIdentifier: ARXENA_STANDARD_APPLICATION_UNIVERSAL_IDENTIFIER,
        workspaceId,
      });

    if (!isDefined(arxenaStandardApplication)) {
      return false;
    }

    const applicationId = arxenaStandardApplication.id;
    const objectRows: Array<{ id: string }> = await this.coreDataSource.query(
      `
        SELECT id
        FROM core."objectMetadata"
        WHERE "workspaceId" = $1
          AND "nameSingular" = $2
      `,
      [workspaceId, CANDIDATE_ENRICHMENT_OBJECT_NAME_SINGULAR],
    );

    const objectIds = objectRows.map((row) => row.id);

    if (objectIds.length > 0) {
      await this.coreDataSource.query(
        `
          UPDATE core."objectMetadata"
          SET "applicationId" = $1
          WHERE "workspaceId" = $2
            AND id = ANY($3::uuid[])
        `,
        [applicationId, workspaceId, objectIds],
      );

      await this.coreDataSource.query(
        `
          UPDATE core."fieldMetadata"
          SET "applicationId" = $1
          WHERE "workspaceId" = $2
            AND "objectMetadataId" = ANY($3::uuid[])
        `,
        [applicationId, workspaceId, objectIds],
      );

      await this.coreDataSource.query(
        `
          UPDATE core."view"
          SET "applicationId" = $1
          WHERE "workspaceId" = $2
            AND "objectMetadataId" = ANY($3::uuid[])
        `,
        [applicationId, workspaceId, objectIds],
      );

      await this.coreDataSource.query(
        `
          UPDATE core."viewField"
          SET "applicationId" = $1
          WHERE "workspaceId" = $2
            AND "viewId" IN (
              SELECT id FROM core."view"
              WHERE "workspaceId" = $2
                AND "objectMetadataId" = ANY($3::uuid[])
            )
        `,
        [applicationId, workspaceId, objectIds],
      );

      await this.coreDataSource.query(
        `
          UPDATE core."pageLayout"
          SET "applicationId" = $1
          WHERE "workspaceId" = $2
            AND "objectMetadataId" = ANY($3::uuid[])
        `,
        [applicationId, workspaceId, objectIds],
      );

      await this.coreDataSource.query(
        `
          UPDATE core."pageLayoutTab"
          SET "applicationId" = $1
          WHERE "workspaceId" = $2
            AND "pageLayoutId" IN (
              SELECT id FROM core."pageLayout"
              WHERE "workspaceId" = $2
                AND "objectMetadataId" = ANY($3::uuid[])
            )
        `,
        [applicationId, workspaceId, objectIds],
      );

      await this.coreDataSource.query(
        `
          UPDATE core."pageLayoutWidget"
          SET "applicationId" = $1
          WHERE "workspaceId" = $2
            AND "pageLayoutTabId" IN (
              SELECT id FROM core."pageLayoutTab"
              WHERE "workspaceId" = $2
                AND "pageLayoutId" IN (
                  SELECT id FROM core."pageLayout"
                  WHERE "workspaceId" = $2
                    AND "objectMetadataId" = ANY($3::uuid[])
                )
            )
        `,
        [applicationId, workspaceId, objectIds],
      );

      await this.coreDataSource.query(
        `
          UPDATE core."navigationMenuItem"
          SET "applicationId" = $1
          WHERE "workspaceId" = $2
            AND "targetObjectMetadataId" = ANY($3::uuid[])
        `,
        [applicationId, workspaceId, objectIds],
      );

      await this.coreDataSource.query(
        `
          UPDATE core."indexMetadata"
          SET "applicationId" = $1
          WHERE "workspaceId" = $2
            AND "objectMetadataId" = ANY($3::uuid[])
        `,
        [applicationId, workspaceId, objectIds],
      );

      await this.coreDataSource.query(
        `
          UPDATE core."searchFieldMetadata"
          SET "applicationId" = $1
          WHERE "workspaceId" = $2
            AND "objectMetadataId" = ANY($3::uuid[])
        `,
        [applicationId, workspaceId, objectIds],
      );
    }

    for (const hostField of CANDIDATE_ENRICHMENT_HOST_EXTENSION_FIELDS) {
      await this.coreDataSource.query(
        `
          UPDATE core."fieldMetadata" AS field
          SET "applicationId" = $1
          FROM core."objectMetadata" AS object
          WHERE field."objectMetadataId" = object.id
            AND field."workspaceId" = $2
            AND object."workspaceId" = $2
            AND object."nameSingular" = $3
            AND field.name = $4
        `,
        [applicationId, workspaceId, hostField.objectName, hostField.fieldName],
      );
    }

    if (objectIds.length > 0) {
      await this.workspaceCacheService.invalidateAndRecompute(workspaceId, [
        'flatApplicationMaps',
        ...ALL_FLAT_ENTITY_MAPS_PROPERTIES,
      ]);
    }

    return objectIds.length > 0;
  }

  private async findArxenaFlatApplicationOrThrow({
    workspaceId,
  }: {
    workspaceId: string;
  }): Promise<FlatApplication> {
    const arxenaApplication =
      await this.applicationService.findByUniversalIdentifier({
        universalIdentifier: ARXENA_STANDARD_APPLICATION_UNIVERSAL_IDENTIFIER,
        workspaceId,
      });

    if (!isDefined(arxenaApplication)) {
      throw new ApplicationException(
        `Arxena standard application not found for workspace ${workspaceId}`,
        ApplicationExceptionCode.APPLICATION_NOT_FOUND,
      );
    }

    return fromApplicationEntityToFlatApplication(arxenaApplication);
  }
}
