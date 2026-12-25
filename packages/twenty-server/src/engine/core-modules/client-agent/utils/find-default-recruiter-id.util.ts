import { type DataSource } from 'typeorm';

import { getWorkspaceSchemaName } from 'src/engine/workspace-datasource/utils/get-workspace-schema-name.util';

// Work that arrives without an owner goes to the first recruiter, preferring
// one who can be reached on WhatsApp
export const findDefaultRecruiterId = async (
  dataSource: DataSource,
  workspaceId: string,
): Promise<string | null> => {
  const rows: Array<{ id: string }> = await dataSource.query(
    `SELECT wm.id
     FROM "${getWorkspaceSchemaName(workspaceId)}"."workspaceMember" wm
     LEFT JOIN core."userWorkspace" uw
       ON uw."userId" = wm."userId" AND uw."workspaceId" = $1 AND uw."deletedAt" IS NULL
     WHERE wm."deletedAt" IS NULL
       AND COALESCE(wm."typeWorkspaceMember"::text, '') <> 'CLIENT_TYPE'
     ORDER BY (uw."whatsappPhoneE164" IS NOT NULL) DESC, wm."createdAt" ASC
     LIMIT 1`,
    [workspaceId],
  );

  return rows[0]?.id ?? null;
};
