// The one rule for which projects a client contact may see. $contactParameter
// is the SQL placeholder that carries the client contact id.
export const clientProjectScopeSql = (
  schema: string,
  contactParameter: string,
): string => `(
  p."primaryClientContactId" = ${contactParameter}
  OR EXISTS (
    SELECT 1 FROM "${schema}"."_clientContact" cc
    WHERE cc.id = ${contactParameter} AND cc."projectId" = p.id AND cc."deletedAt" IS NULL
  )
)`;
