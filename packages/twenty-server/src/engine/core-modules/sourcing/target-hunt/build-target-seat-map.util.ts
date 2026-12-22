import { FITMENT_OUTCOME_KEY } from 'src/engine/core-modules/judge/fitment-keys.util';
import { type OutreachEphemeralPerson } from 'src/engine/core-modules/outreach-command/services/outreach-people-cache.service';

export type TargetSite = { name: string; nearby?: string[] };

export type TargetCompany = {
  name: string;
  alsoKnownAs?: string[];
  sites?: TargetSite[];
};

type SeatPerson = {
  name: string;
  title: string;
  location: string;
  years: number | null;
};

export type CompanySeatMap = {
  company: string;
  // Open while nobody holds the seat, or a named site has no holder near it
  seat: 'filled' | 'open';
  // Passed and at the top of the function: the people the hunt is after
  holdersTotal: number;
  holders: SeatPerson[];
  // Passed, but a deputy or a manager: useful, does not fill the seat
  juniorPasses: SeatPerson[];
  // Senior by title and not passed, with the judge's reason
  nearMisses: Array<SeatPerson & { why: string }>;
  notYetJudged: number;
  sitesWithoutHolder: string[];
};

// Short enough to be read in the reply itself
const MAX_HOLDERS = 12;
const MAX_LISTED = 4;

const SENIOR_TITLE =
  /\b(president|vp|svp|evp|avp|director|md|ceo|coo|cto|cmo|chief|general manager|gm|head|works manager|factory manager|plant manager)\b/;
const BELOW_SEAT_TITLE = /\b(assistant|asst|deputy|dy|associate|agm|dgm)\b/;

const text = (value: unknown): string =>
  typeof value === 'string' ? value.trim() : '';

const normalize = (value: string): string =>
  value
    .toLowerCase()
    .replace(/\./g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();

const holdsSeniorTitle = (title: string): boolean => {
  const normalized = normalize(title);

  return SENIOR_TITLE.test(normalized) && !BELOW_SEAT_TITLE.test(normalized);
};

// The name must open the employer's name: "Cera" is not "Nagarjuna Cera Chem"
const worksAt = (companyName: string, target: TargetCompany): boolean => {
  const employer = `${normalize(companyName)} `;

  return [target.name, ...(target.alsoKnownAs ?? [])]
    .map(normalize)
    .some((name) => name !== '' && employer.startsWith(`${name} `));
};

const toSeatPerson = (row: OutreachEphemeralPerson): SeatPerson => {
  const years =
    row.otherFields?.inferredYearsExperience ??
    row.otherFields?.experienceYears;

  return {
    name: row.name,
    title: row.title,
    location:
      text(row.otherFields?.locationName) || text(row.otherFields?.location),
    years: typeof years === 'number' ? years : null,
  };
};

// Where a person lives, or the plant they wrote next to the employer or title
const isNearSite = (
  row: OutreachEphemeralPerson,
  site: TargetSite,
): boolean => {
  const { location, title } = toSeatPerson(row);
  const places = ` ${normalize(`${location} ${row.companyName ?? ''} ${title}`)} `;

  return [site.name, ...(site.nearby ?? [])]
    .map(normalize)
    .some((place) => place !== '' && places.includes(` ${place} `));
};

// A stored reason opens with the full wording of the rule; keep what follows
const shortReason = (reason: string): string =>
  (reason.split(/\(\d+% against \d+%\)\.\s*/).at(-1) || reason).slice(0, 140);

const failedCount = (row: OutreachEphemeralPerson): number => {
  const rejectedBy = row.otherFields?.sourcingRejectedBy as
    | { flags?: string[] }
    | undefined;

  return rejectedBy?.flags?.length ?? 0;
};

// The same person can be on the tab from Naukri and from LinkedIn
const uniqueByName = <TPerson extends SeatPerson>(
  people: TPerson[],
): TPerson[] => [
  ...new Map(
    people.map((person): [string, TPerson] => [normalize(person.name), person]),
  ).values(),
];

export const buildTargetSeatMap = (
  people: OutreachEphemeralPerson[],
  companies: TargetCompany[],
): CompanySeatMap[] =>
  companies.map((target) => {
    const rows = people.filter((row) => worksAt(row.companyName ?? '', target));
    const outcomeOf = (row: OutreachEphemeralPerson) =>
      text(row.otherFields?.[FITMENT_OUTCOME_KEY]);
    const passed = rows.filter((row) => outcomeOf(row) === 'pass');
    const holderRows = passed.filter((row) => holdsSeniorTitle(row.title));
    const holders = uniqueByName(holderRows.map(toSeatPerson));
    const nearMisses = uniqueByName(
      rows
        .filter(
          (row) =>
            ['fail', 'unknown'].includes(outcomeOf(row)) &&
            holdsSeniorTitle(row.title),
        )
        // The closest first: undecided, then the fewest must-haves missed
        .sort((left, right) => failedCount(left) - failedCount(right))
        .map((row) => ({
          ...toSeatPerson(row),
          why: shortReason(text(row.otherFields?.fitmentReason)),
        })),
    );

    const sitesWithoutHolder = (target.sites ?? [])
      .filter((site) => !holderRows.some((row) => isNearSite(row, site)))
      .map((site) => site.name);

    return {
      company: target.name,
      seat:
        holders.length > 0 && sitesWithoutHolder.length === 0
          ? 'filled'
          : 'open',
      holdersTotal: holders.length,
      holders: holders.slice(0, MAX_HOLDERS),
      juniorPasses: uniqueByName(
        passed.filter((row) => !holdsSeniorTitle(row.title)).map(toSeatPerson),
      ).slice(0, MAX_LISTED),
      nearMisses: nearMisses.slice(0, MAX_LISTED),
      notYetJudged: rows.filter((row) => outcomeOf(row) === '').length,
      sitesWithoutHolder,
    };
  });
