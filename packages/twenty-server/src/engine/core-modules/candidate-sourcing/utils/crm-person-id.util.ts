import { isValidUuid } from 'twenty-shared/utils';

export const CRM_PERSON_ID_KEY = 'crmPersonId';

// Upload rows may name an existing Person in peopleId. Some sources put their
// own person ids there, so only a uuid counts; whether that Person exists is
// checked when it is linked.
export const carryCrmPersonIdOntoDraft = <TDraft extends object>(
  draft: TDraft,
  rawRow: unknown,
): TDraft => {
  const peopleId =
    typeof rawRow === 'object' && rawRow !== null
      ? (rawRow as Record<string, unknown>).peopleId
      : undefined;

  return typeof peopleId === 'string' && isValidUuid(peopleId.trim())
    ? { ...draft, [CRM_PERSON_ID_KEY]: peopleId.trim() }
    : draft;
};

export const readCrmPersonId = (draft: object): string | null => {
  const crmPersonId = (draft as Record<string, unknown>)[CRM_PERSON_ID_KEY];

  return typeof crmPersonId === 'string' && crmPersonId !== ''
    ? crmPersonId
    : null;
};
