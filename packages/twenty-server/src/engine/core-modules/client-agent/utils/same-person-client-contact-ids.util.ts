// A client contact row ties one person to one project, so a client on two
// projects has two rows. Chat history, permissions and project access belong to
// the person: this selects every row of the person behind clientContactId, which
// is a SQL expression.
export const samePersonClientContactIdsSql = (
  schema: string,
  clientContactId: string,
): string => `(
  SELECT same_person.id
  FROM "${schema}"."_clientContact" same_person
  WHERE same_person."deletedAt" IS NULL
    AND (
      same_person.id = ${clientContactId}
      OR same_person."personId" = (
        SELECT source_contact."personId"
        FROM "${schema}"."_clientContact" source_contact
        WHERE source_contact.id = ${clientContactId}
      )
    )
)`;
