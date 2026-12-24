import { type OutreachRow } from 'src/engine/core-modules/outreach-command/rows/outreach-rows.types';
import { outreachRowToEphemeralPerson } from 'src/engine/core-modules/outreach-command/rows/utils/outreach-rows-to-ephemeral.util';
import { type OutreachEphemeralPerson } from 'src/engine/core-modules/outreach-command/services/outreach-people-cache.service';
import { mergePeople } from 'src/engine/core-modules/outreach-command/utils/merge-people.util';
import { personIdentityKeys } from 'src/engine/core-modules/outreach-command/utils/person-identity.util';

// The tab row each search row is about to be merged into, by row key. A person
// has another key in every database, so this asks the tab's own merge rather
// than comparing keys: the two can then never disagree on who is known.
export const matchRowsToTab = (
  people: OutreachEphemeralPerson[],
  rows: OutreachRow[],
): Map<string, string> => {
  const matches = new Map<string, string>();

  if (people.length === 0 || rows.length === 0) {
    return matches;
  }

  const tabIds = new Set(people.map(({ id }) => id));
  const incoming = rows.map(outreachRowToEphemeralPerson);
  const keyIndex = new Map<string, string>();

  mergePeople(people, incoming, { keyIndex });

  for (const person of incoming) {
    const tabId = personIdentityKeys(person)
      .map((key) => keyIndex.get(key))
      .find((id) => id !== undefined);

    if (tabId !== undefined && tabIds.has(tabId)) {
      matches.set(person.id, tabId);
    }
  }

  return matches;
};
