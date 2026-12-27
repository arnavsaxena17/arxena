import { samePersonClientContactIdsSql } from 'src/engine/core-modules/client-agent/utils/same-person-client-contact-ids.util';

// The upgrade's own version of ensureClientContactOnProject. It stays raw SQL:
// it runs before the metadata sync, when the ORM does not match the tables yet,
// and an upgrade must not set off workflows or webhooks.
export const putClientContactOnProject = async ({
  runQuery,
  schema,
  clientContactId,
  projectId,
}: {
  runQuery: (sql: string, parameters: unknown[]) => Promise<unknown>;
  schema: string;
  clientContactId: string;
  projectId: string;
}): Promise<string | null> => {
  const table = `"${schema}"."_clientContact"`;
  const rows = (await runQuery(
    `WITH source AS (
       SELECT * FROM ${table} WHERE id = $1::uuid AND "deletedAt" IS NULL
     ), existing AS (
       SELECT id FROM ${table}
       WHERE "projectId" = $2::uuid
         AND id IN ${samePersonClientContactIdsSql(schema, '$1::uuid')}
       LIMIT 1
     ), filled AS (
       UPDATE ${table} SET "projectId" = $2::uuid, "updatedAt" = now()
       WHERE NOT EXISTS (SELECT 1 FROM existing)
         AND id = (
           SELECT blank.id FROM ${table} blank
           JOIN source ON source."companyId" IS NOT DISTINCT FROM blank."companyId"
           WHERE blank."projectId" IS NULL
             AND blank.id IN ${samePersonClientContactIdsSql(schema, '$1::uuid')}
           ORDER BY (blank.id = source.id) DESC, blank."createdAt" LIMIT 1
         )
       RETURNING id
     ), copied AS (
       INSERT INTO ${table}
         (name, "personId", "companyId", "projectId", "clientRole", "userId",
          "workspaceMemberId", "otherFields",
          "createdBySource", "updatedBySource", "createdByName", "updatedByName")
       SELECT name, "personId", "companyId", $2::uuid, "clientRole", "userId",
              "workspaceMemberId", "otherFields",
              'SYSTEM', 'SYSTEM', 'System', 'System'
       FROM source
       WHERE NOT EXISTS (SELECT 1 FROM existing)
         AND NOT EXISTS (SELECT 1 FROM filled)
       RETURNING id
     )
     SELECT id FROM existing
     UNION ALL SELECT id FROM filled
     UNION ALL SELECT id FROM copied`,
    [clientContactId, projectId],
  )) as Array<{ id: string }>;

  return rows[0]?.id ?? null;
};
