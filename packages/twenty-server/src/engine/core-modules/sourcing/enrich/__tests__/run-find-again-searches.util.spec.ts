import { type OutreachRow } from 'src/engine/core-modules/outreach-command/rows/outreach-rows.types';
import {
  MAX_SEARCHES_PER_CALL,
  runFindAgainSearches,
  type FindAgainPage,
} from 'src/engine/core-modules/sourcing/enrich/run-find-again-searches.util';

const LETTERS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';

const person = (index: number, experience: string[] = []) => ({
  id: `id-${index}`,
  name: `Asha ${LETTERS[index]}erma`,
  title: 'Plant Head',
  companyName: `${LETTERS[index]}colite Works`,
  otherFields: {
    inferredYearsExperience: 20,
    experience: experience.map((company) => ({ company })),
  },
});

const pageRow = (
  { name, companyName }: { name: string; companyName: string },
  employer = companyName,
) =>
  ({
    key: `${name}|${employer}`,
    id: `${name}|${employer}`,
    name,
    title: 'Plant Head',
    companyName: employer,
    linkedinUrl: '',
    email: '',
    otherFields: { profileUrl: `https://resdex.test/${name}` },
  }) as unknown as OutreachRow;

const run = async (
  people: ReturnType<typeof person>[],
  answer: (keywords: string, call: number) => FindAgainPage,
) => {
  let active = 0;
  let mostAtOnce = 0;
  const keywords: string[] = [];
  const onFound = jest.fn();
  const result = await runFindAgainSearches({
    people,
    onFound,
    search: async (query) => {
      active += 1;
      mostAtOnce = Math.max(mostAtOnce, active);
      await Promise.resolve();
      active -= 1;
      keywords.push(query.keywords ?? '');

      return answer(query.keywords ?? '', keywords.length);
    },
  });

  return { result, keywords, mostAtOnce, onFound };
};

const nobody: FindAgainPage = { rows: [], matches: 0 };

describe('runFindAgainSearches', () => {
  it('should bring ten people back in two searches, one at a time', async () => {
    const people = Array.from({ length: 10 }, (_, index) => person(index));
    const { result, mostAtOnce, onFound } = await run(people, () => ({
      rows: people.map((wanted) => pageRow(wanted)),
      matches: 10,
    }));

    expect(result.found).toHaveLength(10);
    expect(result.searchesRun).toBeLessThanOrEqual(2);
    expect(mostAtOnce).toBe(1);
    expect(onFound).toHaveBeenCalled();
  });

  it('should search alone only for whoever the shared search missed', async () => {
    const people = [person(0), person(1)];
    const { result, keywords } = await run(people, (_keywords, call) => ({
      rows: [pageRow(people[call === 1 ? 0 : 1])],
      matches: 1,
    }));

    expect(keywords).toEqual([
      '("Acolite Works" OR "Bcolite Works")',
      '"Bcolite Works"',
    ]);
    expect(result.found).toHaveLength(2);
    expect(result.notFound).toEqual([]);
  });

  it('should narrow a cut-off pool, then try former employers, then report a namesake', async () => {
    const wanted = person(0, ['Old Tiles']);
    const { result, keywords } = await run([wanted], (_keywords, call) =>
      call === 1
        ? { rows: [], matches: 400 }
        : { rows: [pageRow(wanted, 'Zenith Glass')], matches: 1 },
    );

    expect(keywords).toEqual([
      '"Acolite Works"',
      '"Acolite Works" AND "Old Tiles"',
      '"Acolite Works" AND "Old Tiles"',
    ]);
    expect(result.found).toEqual([]);
    expect(result.notFound[0].namesakes).toHaveLength(1);
  });

  it('should stop at the first error and hand back who is left', async () => {
    const people = Array.from({ length: 10 }, (_, index) => person(index));
    const { result } = await run(people, (_keywords, call) =>
      call === 1
        ? { rows: [pageRow(people[0])], matches: 1 }
        : { error: 'logged out' },
    );

    expect(result.searchesRun).toBe(2);
    expect(result.error).toBe('logged out');
    expect(result.found).toHaveLength(1);
    expect(result.notFound).toEqual([]);
    expect(result.notSearched).toHaveLength(9);
  });

  it('should stop at the search limit without losing anyone', async () => {
    const people = Array.from({ length: 20 }, (_, index) => person(index));
    const { result } = await run(people, () => nobody);

    expect(result.searchesRun).toBe(MAX_SEARCHES_PER_CALL);
    expect(result.notFound.length + result.notSearched.length).toBe(20);
    expect(result.notFound.length).toBeGreaterThan(0);
  });

  it('should set apart a person with nothing to search on', async () => {
    const { result } = await run(
      [{ ...person(0), companyName: '' }],
      () => nobody,
    );

    expect(result.searchesRun).toBe(0);
    expect(result.cannotSearch).toHaveLength(1);
    expect(result.notSearched).toEqual([]);
  });
});
