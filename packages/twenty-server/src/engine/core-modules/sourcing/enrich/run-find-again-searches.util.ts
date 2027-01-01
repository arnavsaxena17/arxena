import { isNonEmptyString } from '@sniptt/guards';

import { type OutreachRow } from 'src/engine/core-modules/outreach-command/rows/outreach-rows.types';
import { normalizePersonName } from 'src/engine/core-modules/outreach-command/utils/person-identity.util';
import {
  buildFindAgainSearches,
  type FindAgainSearch,
} from 'src/engine/core-modules/sourcing/enrich/build-find-again-searches.util';
import { NAUKRI_PAGE_SIZE } from 'src/engine/core-modules/sourcing/sources/naukri.source';
import { matchRowsToTab } from 'src/engine/core-modules/sourcing/utils/match-rows-to-tab.util';
import { toEphemeralPerson } from 'src/engine/core-modules/tool/tools/outreach-target-people-tool/upsert-outreach-target-people-tool';

const PEOPLE_PER_SEARCH = 8;
// Links last 20 minutes and a search can take a minute: with more, the first
// links would be dead before the last search ends
export const MAX_SEARCHES_PER_CALL = 10;

type FindAgainRow = Parameters<typeof toEphemeralPerson>[0] & { id: string };
type Search = FindAgainSearch<FindAgainRow>['search'];

// What one search showed: its first page, and how many it matches in all
export type FindAgainPage =
  | { rows: OutreachRow[]; matches: number | null }
  | { error: string };

export type FoundAgain<TRow> = { wanted: TRow; row: OutreachRow };

// Runs the searches one at a time: shared ones first, then one person at a
// time for whoever those miss
export const runFindAgainSearches = async <TRow extends FindAgainRow>({
  people,
  search,
  onFound,
}: {
  people: TRow[];
  search: (query: Search) => Promise<FindAgainPage>;
  // Called after each search, so a later failure loses nothing
  onFound: (found: FoundAgain<TRow>[]) => Promise<void>;
}) => {
  const waiting = new Map(people.map((person) => [person.id, person]));
  const namesakes = new Map<string, Map<string, OutreachRow>>();
  const found: FoundAgain<TRow>[] = [];
  const notFound: TRow[] = [];
  let searchesRun = 0;
  let error: string | undefined;

  const canSearch = () =>
    error === undefined && searchesRun < MAX_SEARCHES_PER_CALL;

  // How many people the search matches; undefined when it could not be read
  const run = async (query: Search): Promise<number | undefined> => {
    searchesRun += 1;

    const page = await search(query);

    if ('error' in page) {
      error = page.error;

      return undefined;
    }

    const rows = page.rows.filter((row) =>
      isNonEmptyString(row.otherFields?.profileUrl),
    );
    const wantedIds = matchRowsToTab(
      [...waiting.values()].map(toEphemeralPerson),
      rows,
    );
    const foundNow: FoundAgain<TRow>[] = [];

    for (const row of rows) {
      const wanted = waiting.get(wantedIds.get(row.key) ?? '');

      if (wanted !== undefined) {
        waiting.delete(wanted.id);
        foundNow.push({ wanted, row });
      }
    }

    // Same name at another employer: they may have moved, or be a namesake
    for (const wanted of waiting.values()) {
      const name = normalizePersonName(wanted.name);
      const known = namesakes.get(wanted.id) ?? new Map<string, OutreachRow>();

      rows
        .filter((row) => normalizePersonName(row.name) === name)
        .forEach((row) => known.set(row.key, row));
      namesakes.set(wanted.id, known);
    }

    found.push(...foundNow);
    await onFound(foundNow);

    return page.matches ?? 0;
  };

  const groups = buildFindAgainSearches(people, PEOPLE_PER_SEARCH);
  const searchable = groups.flatMap((group) => group.people);
  const matchesAlone = new Map<string, number>();

  for (const group of groups) {
    if (!canSearch()) {
      break;
    }

    const matches = await run(group.search);

    if (group.people.length === 1 && matches !== undefined) {
      matchesAlone.set(group.people[0].id, matches);
    }
  }

  for (const person of searchable) {
    const [alone] = buildFindAgainSearches([person], 1);

    if (waiting.has(person.id) && !matchesAlone.has(person.id) && canSearch()) {
      const matches = await run(alone.search);

      if (matches !== undefined) {
        matchesAlone.set(person.id, matches);
      }
    }

    const matches = matchesAlone.get(person.id);

    if (!waiting.has(person.id) || matches === undefined) {
      continue;
    }

    const remaining: Search[] = [
      ...(matches > NAUKRI_PAGE_SIZE && alone.narrowedKeywords !== undefined
        ? [{ ...alone.search, keywords: alone.narrowedKeywords }]
        : []),
      ...(alone.ifNotFound ?? []).map((keywords) => {
        const { designation: _designation, ...query } = alone.search;

        return { ...query, keywords };
      }),
    ];

    while (remaining.length > 0 && waiting.has(person.id) && canSearch()) {
      await run(remaining[0]);

      if (error === undefined) {
        remaining.shift();
      }
    }

    if (remaining.length === 0 && waiting.delete(person.id)) {
      notFound.push(person);
    }
  }

  const cannotSearch = people.filter((person) => !searchable.includes(person));

  cannotSearch.forEach(({ id }) => waiting.delete(id));

  return {
    found,
    notFound: notFound.map((wanted) => ({
      wanted,
      namesakes: [...(namesakes.get(wanted.id)?.values() ?? [])],
    })),
    cannotSearch,
    // Left by the search limit or an error
    notSearched: [...waiting.values()],
    searchesRun,
    error,
  };
};
