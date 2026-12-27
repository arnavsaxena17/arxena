import { samePersonClientContactIdsSql } from 'src/engine/core-modules/client-agent/utils/same-person-client-contact-ids.util';

// The one rule for which projects a client may see: those that any of their
// contact rows is on. contactExpression is a SQL placeholder or column that
// carries one client contact id, and the query must alias the project as p.
export const clientProjectScopeSql = (
  schema: string,
  contactExpression: string,
): string => `EXISTS (
  SELECT 1 FROM "${schema}"."_clientContact" scoped_contact
  WHERE scoped_contact."projectId" = p.id
    AND scoped_contact.id IN ${samePersonClientContactIdsSql(schema, contactExpression)}
)`;
