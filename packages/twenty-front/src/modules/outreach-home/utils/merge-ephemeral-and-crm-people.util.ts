import { isNonEmptyString } from '@sniptt/guards';

import { type OutreachPersonRow } from '@/outreach-home/types/outreach-home.types';

const LINKEDIN_IN_PATH = /linkedin\.com\/(?:mwlite\/)?in\/([^/?#]+)/i;

const safeDecodeUriComponent = (value: string): string => {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
};

// Match CRM + Redis rows across www / in / bare hosts by profile slug.
export const normalizeOutreachPersonLinkedinKey = (
  linkedinUrl: string,
): string => {
  const trimmed = linkedinUrl.trim();

  if (!trimmed) {
    return '';
  }

  const inMatch = LINKEDIN_IN_PATH.exec(trimmed);

  if (isNonEmptyString(inMatch?.[1])) {
    const slug = safeDecodeUriComponent(inMatch[1])
      .replace(/\/+$/, '')
      .normalize('NFC')
      .toLowerCase();

    return `in/${slug}`;
  }

  return trimmed
    .toLowerCase()
    .replace(/^https?:\/\//, '')
    .replace(/^www\./, '')
    .replace(/\/+$/, '')
    .split('?')[0];
};

const toFields = (value: unknown): Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};

type PersonWithUniqueKey = { uniqueStringKey?: string; otherFields?: unknown };

const uniqueKeyOf = (person: PersonWithUniqueKey): string => {
  const key =
    person.uniqueStringKey ?? toFields(person.otherFields).uniqueStringKey;

  return isNonEmptyString(key) ? `unique:${key}` : '';
};

export const outreachPersonMergeKey = (
  person: {
    id: string;
    linkedinUrl: string;
  } & PersonWithUniqueKey,
): string => {
  const linkedinKey = normalizeOutreachPersonLinkedinKey(person.linkedinUrl);

  if (isNonEmptyString(linkedinKey)) {
    return `linkedin:${linkedinKey}`;
  }

  // Naukri people have no LinkedIn URL
  return uniqueKeyOf(person) || `id:${person.id}`;
};

// The saved record keeps the scores it was saved with; the sourced row holds
// the current ones
const withSourcedFields = (
  person: OutreachPersonRow,
  sourced: OutreachPersonRow,
): OutreachPersonRow => {
  const sourcedFields = toFields(sourced.otherFields);

  return {
    ...person,
    title: person.title || sourced.title,
    companyName: person.companyName || sourced.companyName,
    contactEmail:
      person.contactEmail ||
      person.email ||
      sourced.contactEmail ||
      sourced.email,
    contactPhone: person.contactPhone || sourced.contactPhone,
    otherFields: {
      ...sourcedFields,
      ...toFields(person.otherFields),
      ...Object.fromEntries(
        Object.entries(sourcedFields).filter(([key]) =>
          key.startsWith('fitment'),
        ),
      ),
    },
  };
};

// CRM enrolled rows win: Stage / Next come from Candidate.outreachSequenceStage.
export const mergeEphemeralAndCrmPeople = (
  ephemeralPeople: OutreachPersonRow[],
  crmPeople: OutreachPersonRow[],
): OutreachPersonRow[] => {
  const byKey = new Map<string, OutreachPersonRow>();

  const keyByUniqueKey = new Map<string, string>();

  for (const person of ephemeralPeople) {
    const key = outreachPersonMergeKey(person);

    byKey.set(key, person);
    keyByUniqueKey.set(uniqueKeyOf(person), key);
  }

  keyByUniqueKey.delete('');

  for (const person of crmPeople) {
    // The two rows can differ in having a LinkedIn URL, so either key matches
    const ownKey = outreachPersonMergeKey(person);
    const key = byKey.has(ownKey)
      ? ownKey
      : (keyByUniqueKey.get(uniqueKeyOf(person)) ?? ownKey);
    const existing = byKey.get(key);

    byKey.set(
      key,
      existing === undefined || existing.candidateId !== undefined
        ? person
        : withSourcedFields(person, existing),
    );
  }

  return [...byKey.values()];
};
