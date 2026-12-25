// Records that stand for a Person in a project or company. Picking an existing
// Person first keeps the server from having to guess, or create a second one.
export const PERSON_LINK_FIELD_BY_OBJECT_NAME_SINGULAR: Partial<
  Record<string, 'peopleId' | 'personId'>
> = {
  candidate: 'peopleId',
  clientContact: 'personId',
};
