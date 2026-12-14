import { isNonEmptyString } from '@sniptt/guards';
import { normalizeFitmentScore } from 'twenty-shared/arx';
import { isValidUuid } from 'twenty-shared/utils';

import { personIdentityKeys } from 'src/engine/core-modules/outreach-command/utils/person-identity.util';

// People-tab rows that were never enrolled are keyed by content-hash ids, not
// UUIDs. Only UUIDs can be looked up in the candidate/person tables, so the two
// kinds of id must be handled by different paths.
export const partitionSelectedPersonIds = (
  personIds: string[],
): { uuidPersonIds: string[]; hashPersonIds: string[] } => {
  const uuidPersonIds: string[] = [];
  const hashPersonIds: string[] = [];

  for (const personId of personIds) {
    if (isValidUuid(personId)) {
      uuidPersonIds.push(personId);
    } else {
      hashPersonIds.push(personId);
    }
  }

  return { uuidPersonIds, hashPersonIds };
};

// The shape upload-profiles-to-crm expects under `linkedin_search_results`. Kept
// minimal on purpose: these are the fields enrollment needs to create the
// Person + Candidate records.
export type EnrollablePersonRow = {
  id: string;
  name: string;
  title?: string;
  companyName: string;
  linkedinUrl: string;
  email?: string;
  // Fitment the sourcing run scored on the tab. Carried through so the CRM
  // candidate keeps the score that justified enrolling it; without this the
  // shortlist has nothing to rank on once the row leaves the tab.
  fitmentOutcome?: string;
  fitmentScore?: number | string;
  fitmentReason?: string;
};

export type EnrollmentProfileRow = {
  name: string;
  title: string;
  company: string;
  companyName: string;
  linkedinUrl: string;
  profileUrl: string;
  email: string;
  fitmentOutcome?: string;
  fitmentScore?: number | string;
  fitmentReason?: string;
};

// Only the keys that carry a value, so an unscored row does not write empty
// fitment fields onto the candidate.
const fitmentFields = (
  row: EnrollablePersonRow,
): Pick<
  EnrollmentProfileRow,
  'fitmentOutcome' | 'fitmentScore' | 'fitmentReason'
> => ({
  ...(isNonEmptyString(row.fitmentOutcome) && {
    fitmentOutcome: row.fitmentOutcome,
  }),
  ...(row.fitmentScore !== undefined &&
    row.fitmentScore !== null &&
    row.fitmentScore !== '' && { fitmentScore: row.fitmentScore }),
  ...(isNonEmptyString(row.fitmentReason) && {
    fitmentReason: row.fitmentReason,
  }),
});

// The judge writes camelCase keys; older rows carry the snake_case spelling.
// Both are read so a row scored before the rename still enrolls with its score.
export const readFitmentOutcome = (
  otherFields: Record<string, unknown>,
): string | undefined => {
  const value = otherFields.fitmentOutcome ?? otherFields.fitment_outcome;

  return isNonEmptyString(value) ? value : undefined;
};

export const readFitmentScore = (
  otherFields: Record<string, unknown>,
): number | string | undefined => {
  const value = otherFields.fitmentScore ?? otherFields.fitment_score;

  if (typeof value !== 'number' && !isNonEmptyString(value)) {
    return undefined;
  }

  // Rows scored before the 0..100 scale was settled carry a 0..1 fraction;
  // normalising here keeps an old row ranking with a new one
  return normalizeFitmentScore(value) ?? value;
};

export const readFitmentReason = (
  otherFields: Record<string, unknown>,
): string | undefined => {
  const value = otherFields.fitmentReason ?? otherFields.fitment_reason;

  return isNonEmptyString(value) ? value : undefined;
};

export const buildEnrollmentProfileRows = (
  rows: EnrollablePersonRow[],
): EnrollmentProfileRow[] =>
  rows.map((row) => ({
    name: row.name,
    title: row.title ?? '',
    company: row.companyName,
    companyName: row.companyName,
    linkedinUrl: row.linkedinUrl,
    profileUrl: row.linkedinUrl,
    email: row.email ?? '',
    ...fitmentFields(row),
  }));

// A person can be recognised by LinkedIn slug, email, or name+company. The
// index stores every key so a row matches whichever identity survives the
// trip through the People tab.
export type EnrolledPersonIdentity = {
  // Absent for a blocked person who is not enrolled in this project: the key
  // still has to count as do-not-contact, but it resolves to no candidate.
  candidateId?: string;
  name: string;
  companyName: string;
  email: string;
  linkedinUrl: string;
  doNotContact: boolean;
};

export type EnrollmentIndex = {
  candidateIdByKey: Map<string, string>;
  doNotContactKeys: Set<string>;
};

export const buildEnrollmentIndex = (
  people: EnrolledPersonIdentity[],
): EnrollmentIndex => {
  const candidateIdByKey = new Map<string, string>();
  const doNotContactKeys = new Set<string>();

  for (const person of people) {
    const keys = personIdentityKeys({
      name: person.name,
      companyName: person.companyName,
      email: person.email,
      linkedinUrl: person.linkedinUrl,
    });

    for (const key of keys) {
      if (isNonEmptyString(person.candidateId) && !candidateIdByKey.has(key)) {
        candidateIdByKey.set(key, person.candidateId);
      }

      if (person.doNotContact) {
        doNotContactKeys.add(key);
      }
    }
  }

  return { candidateIdByKey, doNotContactKeys };
};

export const matchCandidateByPersonIdentity = (
  person: {
    name: string;
    companyName: string;
    email?: string;
    linkedinUrl?: string;
  },
  index: EnrollmentIndex,
): string | undefined => {
  const keys = personIdentityKeys({
    name: person.name,
    companyName: person.companyName,
    email: person.email,
    linkedinUrl: person.linkedinUrl,
  });

  for (const key of keys) {
    const candidateId = index.candidateIdByKey.get(key);

    if (candidateId !== undefined) {
      return candidateId;
    }
  }

  return undefined;
};

export const isPersonKnownDoNotContact = (
  person: {
    name: string;
    companyName: string;
    email?: string;
    linkedinUrl?: string;
  },
  index: EnrollmentIndex,
): boolean => {
  const keys = personIdentityKeys({
    name: person.name,
    companyName: person.companyName,
    email: person.email,
    linkedinUrl: person.linkedinUrl,
  });

  return keys.some((key) => index.doNotContactKeys.has(key));
};
