import { type OutreachEphemeralPerson } from 'src/engine/core-modules/outreach-command/services/outreach-people-cache.service';

// A People-tab row or a CRM candidate
type FindAgainPerson = Partial<
  Pick<OutreachEphemeralPerson, 'title' | 'companyName' | 'otherFields'>
>;

// One Resdex search form, filled from saved profiles. It never holds a
// person's name: Resdex does not allow a search by name.
export type FindAgainSearch = {
  keywords: string;
  designation: string;
  minExperience?: number;
  maxExperience?: number;
  // How many of the people wanted this search should bring back
  people: number;
  // Terms to AND onto keywords when the pool is still too large to read
  narrowWith?: string[];
  // A saved link proves they are on Resdex, not that they were active lately
  activeIn: 'All resumes';
  // One person only: keywords to try next, in order, without the designation.
  // Titles get reworded and people change jobs; former employers stay.
  ifNotFound?: string[];
};

const MAX_NARROWING_TERMS = 3;
// Years on a profile move on while the saved copy stands still
const EXPERIENCE_MARGIN_YEARS = 1;

// Saved jobs and schools hold their name as text or as { name }
const clean = (value: unknown): string => {
  const text =
    typeof value === 'object' && value !== null && 'name' in value
      ? value.name
      : value;

  return typeof text === 'string'
    ? text.replace(/["()]/g, ' ').replace(/\s+/g, ' ').trim()
    : '';
};

// "Kajaria Ceramics Pvt. Ltd., Morbi" is written many ways; the brand is not
const employerOf = (value: unknown): string =>
  clean(value)
    .split(',')[0]
    .replace(
      /[\s,]*\b(?:p\b[\s.]*)?(private|pvt|limited|ltd|llp|inc|co)\b\.?/gi,
      '',
    )
    .replace(/[\s,.&-]+$/, '')
    .trim();

const anyOf = (terms: string[]): string => {
  const unique = [
    ...new Map(
      terms
        .filter((term) => term !== '')
        .map((term): [string, string] => [term.toLowerCase(), term]),
    ).values(),
  ].map((term) => `"${term}"`);

  return unique.length > 1 ? `(${unique.join(' OR ')})` : (unique[0] ?? '');
};

const listOf = (value: unknown): Record<string, unknown>[] =>
  Array.isArray(value)
    ? value.filter(
        (item): item is Record<string, unknown> =>
          typeof item === 'object' && item !== null,
      )
    : [];

const formerEmployersOf = (row: FindAgainPerson): string[] => {
  const current = employerOf(row.companyName).toLowerCase();

  return listOf(row.otherFields?.experience)
    .map((job) => employerOf(job.company))
    .filter(
      (employer, index, all) =>
        employer !== '' &&
        employer.toLowerCase() !== current &&
        all.indexOf(employer) === index,
    );
};

// What few others share: earlier employers first, then where they studied
const rareTermsOf = (row: FindAgainPerson): string[] => [
  ...formerEmployersOf(row),
  ...listOf(row.otherFields?.education)
    .map((school) => clean(school.institute))
    .filter((school) => school !== ''),
];

const fallbackKeywordsOf = (row: FindAgainPerson): string[] => {
  const current = employerOf(row.companyName);
  const [last, earlier] = formerEmployersOf(row);
  const allOf = (...employers: (string | undefined)[]): string =>
    employers.map((employer) => `"${employer}"`).join(' AND ');

  return [
    ...(current !== '' ? [last ? allOf(current, last) : allOf(current)] : []),
    ...(last && earlier ? [allOf(last, earlier)] : []),
  ];
};

const yearsOf = (row: FindAgainPerson): number | undefined => {
  // Tab rows and CRM candidates name it differently
  const years =
    row.otherFields?.inferredYearsExperience ??
    row.otherFields?.inferred_years_experience;

  return typeof years === 'number' && Number.isFinite(years)
    ? years
    : undefined;
};

export const buildFindAgainSearches = (
  rows: FindAgainPerson[],
  peoplePerSearch: number,
): FindAgainSearch[] => {
  // Neighbours in years keep the experience band of a shared search narrow
  const searchable = rows
    .filter(
      (row) =>
        employerOf(row.companyName) !== '' || rareTermsOf(row).length > 0,
    )
    .sort((left, right) => (yearsOf(left) ?? 0) - (yearsOf(right) ?? 0));
  const searches: FindAgainSearch[] = [];

  for (
    let index = 0;
    index < searchable.length;
    index += Math.max(peoplePerSearch, 1)
  ) {
    const group = searchable.slice(index, index + Math.max(peoplePerSearch, 1));
    const years = group.map(yearsOf);
    const known = years.filter((value): value is number => value !== undefined);
    const titles = group.map((row) => clean(row.title));
    const rare = group.length === 1 ? rareTermsOf(group[0]) : [];
    const ifNotFound = group.length === 1 ? fallbackKeywordsOf(group[0]) : [];

    searches.push({
      keywords: anyOf(
        group.map(
          (row) => employerOf(row.companyName) || (rareTermsOf(row)[0] ?? ''),
        ),
      ),
      // One untitled person would be shut out by the others' titles
      designation: titles.every((title) => title !== '') ? anyOf(titles) : '',
      ...(known.length === group.length && {
        minExperience: Math.max(
          Math.min(...known) - EXPERIENCE_MARGIN_YEARS,
          0,
        ),
        maxExperience: Math.max(...known) + EXPERIENCE_MARGIN_YEARS,
      }),
      activeIn: 'All resumes',
      people: group.length,
      ...(rare.length > 0 && {
        narrowWith: rare.slice(0, MAX_NARROWING_TERMS),
      }),
      ...(ifNotFound.length > 0 && { ifNotFound }),
    });
  }

  return searches;
};
