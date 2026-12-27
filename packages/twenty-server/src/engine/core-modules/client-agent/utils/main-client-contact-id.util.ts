// The contact the agents deal with first on a project: the one marked as main,
// or else the one added first. projectId is a SQL expression.
export const mainClientContactIdSql = (
  schema: string,
  projectId: string,
): string => `(
  SELECT project_contact.id
  FROM "${schema}"."_clientContact" project_contact
  WHERE project_contact."projectId" = ${projectId}
    AND project_contact."deletedAt" IS NULL
  ORDER BY project_contact."isMain" DESC NULLS LAST,
           project_contact."createdAt", project_contact.id
  LIMIT 1
)`;
