import { isNonEmptyString } from '@sniptt/guards';

import { type OutreachEphemeralPerson } from 'src/engine/core-modules/outreach-command/services/outreach-people-cache.service';
import {
  linkedinUrlsAreComparable,
  normalizeCompanyName,
  personIdentityKeys,
  type PersonIdentityInput,
} from 'src/engine/core-modules/outreach-command/utils/person-identity.util';
import { personNamesRoughlyMatch } from 'src/engine/core-modules/tool/tools/find-people-by-company-tool/person-name-matching.util';

type SavedPerson = PersonIdentityInput & { uniqueStringKey?: string };

// Finds the tab row a saved record came from. The save can shorten a name
// ("Arun J Lath" becomes "Arun Lath") and Naukri people have no profile URL,
// so the key the save wrote comes first, then the shared identity keys, then a
// close name at the same employer.
export const buildTabRowFinder = (
  people: OutreachEphemeralPerson[],
): ((saved: SavedPerson) => OutreachEphemeralPerson | undefined) => {
  const byKey = new Map<string, OutreachEphemeralPerson>();
  const byCompany = new Map<string, OutreachEphemeralPerson[]>();

  for (const person of people) {
    const savedKey = person.otherFields?.uniqueStringKey;

    for (const key of [
      ...(isNonEmptyString(savedKey) ? [`saved:${savedKey}`] : []),
      ...personIdentityKeys(person),
    ]) {
      if (!byKey.has(key)) {
        byKey.set(key, person);
      }
    }

    const company = normalizeCompanyName(person.companyName ?? '');

    if (company !== '') {
      byCompany.set(company, [...(byCompany.get(company) ?? []), person]);
    }
  }

  return (saved) => {
    for (const key of [
      `saved:${saved.uniqueStringKey ?? ''}`,
      ...personIdentityKeys(saved),
    ]) {
      const match = byKey.get(key);

      if (match !== undefined) {
        return match;
      }
    }

    const closeNames = (
      byCompany.get(normalizeCompanyName(saved.companyName ?? '')) ?? []
    ).filter(
      (person) =>
        !linkedinUrlsAreComparable(person.linkedinUrl, saved.linkedinUrl) &&
        personNamesRoughlyMatch(person.name, saved.name),
    );

    // Two close names say nothing about which one this is
    return closeNames.length === 1 ? closeNames[0] : undefined;
  };
};
