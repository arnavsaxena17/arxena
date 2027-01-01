import { isDefined } from 'twenty-shared/utils';
import { z } from 'zod';

import { type SourcingSpecDraft } from 'src/engine/core-modules/outreach-command/utils/sourcing-spec.util';

// Naukri's Notice Period radio labels, as the form shows them
export const RESDEX_NOTICE_PERIODS = [
  'Any',
  '0 - 15 days',
  '1 month',
  '2 months',
  '3 months',
  'More than 3 months',
  'Currently serving notice period',
] as const;

// More than this many matches is mostly people who will not fit: narrow the
// search before reading it
export const RESDEX_LARGE_POOL = 1000;

// The Resdex advanced search form, filled server-side by the sandbox script.
// Only the filters a search turns on; the long tail (department, industry,
// education, diversity) is set by hand with the computer tool.
export const ResdexSearchZodSchema = z.object({
  keywords: z
    .string()
    .optional()
    .describe(
      'Boolean keywords matched anywhere in the resume (Boolean is turned on for you). Use for industry or domain terms; put titles in designation.',
    ),
  designation: z
    .string()
    .optional()
    .describe(
      'Boolean title expression matched on the current designation. Always fill it for a role search.',
    ),
  minExperience: z
    .number()
    .min(0)
    .max(50)
    .optional()
    .describe(
      "Years. Required, and never below the brief's minimum, when the brief has one.",
    ),
  maxExperience: z.number().min(0).max(50).optional().describe('Years'),
  locations: z
    .array(z.string())
    .optional()
    .describe(
      'Current locations, one city each, written as Naukri suggests it. A city with no exact suggestion is refused with the ones offered.',
    ),
  includeRelocating: z
    .boolean()
    .optional()
    .describe('Also people who prefer to relocate to the locations'),
  minSalaryLacs: z.number().min(0).optional().describe('Annual CTC, lacs'),
  maxSalaryLacs: z.number().min(0).optional().describe('Annual CTC, lacs'),
  includeUndisclosedSalary: z
    .boolean()
    .optional()
    .describe('Also people who did not disclose salary; only for a thin pool'),
  activeIn: z
    .string()
    .optional()
    .describe(
      'The Active in option exactly as the form shows it: "1 day", "3 days", "7 days", "15 days", "30 days", "2 months", "3 months", "6 months" (Naukri default), "1 year" or "All resumes".',
    ),
  companies: z
    .array(z.string())
    .optional()
    .describe(
      'Current companies, one name each (no Boolean). Not enough alone: send keywords or designation too.',
    ),
  excludeCompanies: z
    .array(z.string())
    .optional()
    .describe(
      'Companies to leave out, one name each. Always include the hiring company.',
    ),
  noticePeriod: z.enum(RESDEX_NOTICE_PERIODS).optional(),
  countOnly: z
    .boolean()
    .optional()
    .describe(
      "Required with search fields. true: return how many match and who they are (name, title, employer, years; the profile link too for 40 or fewer), and save nobody. For people already on the tab or in the CRM use open_passed_profiles find_again instead. false: only to source new people; everyone on the page is judged and added to the project's People tab.",
    ),
  acceptLargePool: z
    .boolean()
    .optional()
    .describe(
      `Read a search matching more than ${RESDEX_LARGE_POOL} people (up to the 2,000 row cap). Without it such a search is refused with its count, so you narrow it first.`,
    ),
});

export type ResdexSearch = z.infer<typeof ResdexSearchZodSchema>;

const BOOLEAN_OPERATOR = /\b(AND|OR|NOT)\b/i;

// What Resdex rejects or silently misreads in a Boolean expression
const booleanProblem = (label: string, expression: string): string | null => {
  let depth = 0;

  for (const character of expression) {
    depth += character === '(' ? 1 : character === ')' ? -1 : 0;

    if (depth < 0) {
      return `${label} closes a parenthesis it never opened.`;
    }
  }

  if (depth !== 0) {
    return `${label} has ${depth} unclosed parenthesis(es).`;
  }

  if ((expression.match(/"/g) ?? []).length % 2 !== 0) {
    return `${label} has an unpaired quote.`;
  }

  if (/\bAND\s+NOT\b/i.test(expression)) {
    return `${label} uses "AND NOT", which Resdex rejects. Write "NOT (...)" instead.`;
  }

  if (/\(\s*\)/.test(expression)) {
    return `${label} has an empty group "()".`;
  }

  if (/^\s*(AND|OR)\b|\b(AND|OR|NOT)\s*$/i.test(expression)) {
    return `${label} starts or ends with an operator.`;
  }

  if (/\b(AND|OR|NOT)\s+(AND|OR)\b/i.test(expression)) {
    return `${label} has two operators in a row.`;
  }

  return null;
};

// The brief's minimum years: a search below it finds people the judge fails,
// and lowering it is the recruiter's call, never the agent's
const briefMinimumYears = (spec: SourcingSpecDraft): number | undefined =>
  spec.hard
    .filter((constraint) => constraint.field === 'experience_years')
    .map((constraint) => constraint.range?.min)
    .filter(isDefined)
    .reduce<number | undefined>(
      (highest, min) =>
        highest === undefined || min > highest ? min : highest,
      undefined,
    );

// Why the search cannot run as written, or null. Costs nothing: nothing is
// opened in the browser.
export const resdexSearchRefusal = (
  search: ResdexSearch,
  spec?: SourcingSpecDraft,
): string | null => {
  const keywords = search.keywords?.trim() ?? '';
  const designation = search.designation?.trim() ?? '';

  if (keywords === '' && designation === '') {
    return 'The search needs keywords or designation (a title Boolean in designation for a role search).';
  }

  const problems = [
    keywords !== '' ? booleanProblem('keywords', keywords) : null,
    designation !== '' ? booleanProblem('designation', designation) : null,
  ].filter((problem): problem is string => problem !== null);

  if (
    isDefined(search.minExperience) &&
    isDefined(search.maxExperience) &&
    search.minExperience > search.maxExperience
  ) {
    problems.push('minExperience is above maxExperience.');
  }

  if (
    isDefined(search.minSalaryLacs) &&
    isDefined(search.maxSalaryLacs) &&
    search.minSalaryLacs > search.maxSalaryLacs
  ) {
    problems.push('minSalaryLacs is above maxSalaryLacs.');
  }

  const booleanCompanies = [
    ...(search.companies ?? []),
    ...(search.excludeCompanies ?? []),
  ].filter(
    (company) => BOOLEAN_OPERATOR.test(company) || /[()"]/.test(company),
  );

  if (booleanCompanies.length > 0) {
    problems.push(
      `The company field takes one plain name per entry, no Boolean: ${booleanCompanies.join(', ')}.`,
    );
  }

  // Looking someone up saves nobody, so the brief's minimum does not apply
  const minimumYears =
    isDefined(spec) && search.countOnly !== true
      ? briefMinimumYears(spec)
      : undefined;

  if (isDefined(minimumYears) && (search.minExperience ?? 0) < minimumYears) {
    problems.push(
      `The brief requires at least ${minimumYears} years: set minExperience to ${minimumYears} or more. Only the recruiter can lower the minimum (record it on the brief).`,
    );
  }

  return problems.length > 0 ? problems.join(' ') : null;
};

const isNonEmptyList = (list: string[] | undefined): list is string[] =>
  isDefined(list) && list.length > 0;

// What the search was, for the ledger and the agent's next plan
export const describeResdexSearch = (search: ResdexSearch): string =>
  [
    isDefined(search.designation) && `designation: ${search.designation}`,
    isDefined(search.keywords) && `keywords: ${search.keywords}`,
    (isDefined(search.minExperience) || isDefined(search.maxExperience)) &&
      `${search.minExperience ?? ''}-${search.maxExperience ?? ''} yrs`,
    isNonEmptyList(search.locations) && `in ${search.locations.join('/')}`,
    (isDefined(search.minSalaryLacs) || isDefined(search.maxSalaryLacs)) &&
      `${search.minSalaryLacs ?? ''}-${search.maxSalaryLacs ?? ''} L`,
    isDefined(search.activeIn) && `active ${search.activeIn}`,
    isNonEmptyList(search.companies) && `at ${search.companies.join('/')}`,
    isNonEmptyList(search.excludeCompanies) &&
      `not ${search.excludeCompanies.join('/')}`,
    isDefined(search.noticePeriod) && `notice ${search.noticePeriod}`,
  ]
    .filter((part): part is string => typeof part === 'string')
    .join('; ');
