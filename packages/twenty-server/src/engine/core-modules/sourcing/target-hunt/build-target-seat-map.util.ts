import { FITMENT_OUTCOME_KEY } from 'src/engine/core-modules/judge/fitment-keys.util';
import { type OutreachEphemeralPerson } from 'src/engine/core-modules/outreach-command/services/outreach-people-cache.service';

export type TargetCompany = {
  name: string;
  alsoKnownAs?: string[];
};

type KnownPerson = {
  name: string;
  title: string;
  employer: string;
  location: string;
  years: number | null;
  outcome: 'pass' | 'fail' | 'unknown' | 'not_judged';
  why?: string;
};

export type KnownPeopleAtCompany = {
  company: string;
  total: number;
  people: KnownPerson[];
};

// Short enough to be read in the reply itself
const MAX_LISTED = 25;

const OUTCOME_ORDER: Record<KnownPerson['outcome'], number> = {
  pass: 0,
  unknown: 1,
  not_judged: 2,
  fail: 3,
};

const text = (value: unknown): string =>
  typeof value === 'string' ? value.trim() : '';

const normalize = (value: string): string =>
  value
    .toLowerCase()
    .replace(/\./g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();

// The name must open the employer's name: "Cera" is not "Nagarjuna Cera Chem"
const worksAt = (companyName: string, target: TargetCompany): boolean => {
  const employer = `${normalize(companyName)} `;

  return [target.name, ...(target.alsoKnownAs ?? [])]
    .map(normalize)
    .some((name) => name !== '' && employer.startsWith(`${name} `));
};

// A stored reason opens with the full wording of the rule; keep what follows
const shortReason = (reason: string): string =>
  (reason.split(/\(\d+%(?: against \d+%)?\)\.\s*/).at(-1) || reason).slice(
    0,
    140,
  );

const toKnownPerson = (row: OutreachEphemeralPerson): KnownPerson => {
  const years =
    row.otherFields?.inferredYearsExperience ??
    row.otherFields?.experienceYears;
  const stored = text(row.otherFields?.[FITMENT_OUTCOME_KEY]);
  const outcome =
    stored === 'pass' || stored === 'fail' || stored === 'unknown'
      ? stored
      : 'not_judged';
  const why = shortReason(text(row.otherFields?.fitmentReason));

  return {
    name: row.name,
    title: row.title,
    employer: row.companyName ?? '',
    location:
      text(row.otherFields?.locationName) || text(row.otherFields?.location),
    years: typeof years === 'number' ? years : null,
    outcome,
    ...(outcome !== 'pass' && why !== '' && { why }),
  };
};

// Who the tab already holds at each company. Whether a title is the seat, and
// whether the seat is filled, is for the agent to read.
export const buildTargetSeatMap = (
  rows: OutreachEphemeralPerson[],
  companies: TargetCompany[],
): KnownPeopleAtCompany[] =>
  companies.map((target) => {
    const known = rows
      .filter((row) => worksAt(row.companyName ?? '', target))
      .map(toKnownPerson)
      .sort(
        (left, right) =>
          OUTCOME_ORDER[left.outcome] - OUTCOME_ORDER[right.outcome],
      );
    // The same person can be on the tab from Naukri and from LinkedIn
    const people = known.filter(
      (person, index) =>
        known.findIndex(
          (other) => normalize(other.name) === normalize(person.name),
        ) === index,
    );

    return {
      company: target.name,
      total: people.length,
      people: people.slice(0, MAX_LISTED),
    };
  });
