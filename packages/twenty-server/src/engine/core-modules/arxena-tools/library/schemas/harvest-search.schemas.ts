import { z } from 'zod';

import { PAID_SEARCH_RUN_FIELDS } from 'src/engine/core-modules/sourcing/search-tools/run-search-tool.util';

// Harvest reads every list as comma-separated text, so a comma inside a value
// would split it into two
const texts = (description: string) =>
  z
    .array(
      z.string().refine((value) => !value.includes(','), {
        message: 'has a comma; write one plain value per entry',
      }),
    )
    .optional()
    .describe(description);

const labels = (description: string) =>
  z.array(z.string()).optional().describe(description);

const seniority = z
  .array(
    z.enum([
      'owner/partner',
      'cxo',
      'vice_president',
      'director',
      'experienced_manager',
      'entry_level_manager',
      'strategic',
      'senior',
      'entry_level',
      'in_training',
    ]),
  )
  .optional();

const headcount = z
  .array(
    z.enum([
      '1-10',
      '11-50',
      '51-200',
      '201-500',
      '501-1000',
      '1001-5000',
      '5001-10000',
      '10001+',
    ]),
  )
  .optional();

// Field names are Harvest's own, except industries, functions and seniority:
// Harvest takes those as ids, which the server looks up from the names
export const HarvestLeadsInputZodSchema = z.strictObject({
  search: z
    .string()
    .optional()
    .describe(
      'Boolean text matched anywhere on the profile: UPPERCASE AND, OR, NOT, "phrases", parentheses',
    ),
  currentJobTitles: texts('Current job titles, one plain title per entry'),
  excludeCurrentJobTitles: texts('Current titles to leave out'),
  pastJobTitles: texts('Past job titles'),
  locations: texts('Cities or countries: "Pune", "India"'),
  excludeLocations: texts('Places to leave out'),
  currentCompanies: texts('LinkedIn company URLs of current employers'),
  excludeCurrentCompanies: texts('LinkedIn company URLs to leave out'),
  pastCompanies: texts('LinkedIn company URLs of past employers'),
  industries: labels("LinkedIn industry names of the person's employer"),
  excludeIndustries: labels('LinkedIn industry names to leave out'),
  functions: labels(
    'Job functions, as Sales Navigator names them: "Operations", "Quality Assurance"',
  ),
  seniority,
  companyHeadcount: headcount,
  companyHeadquarterLocations: texts("Employer's headquarters"),
  schools: texts('School names'),
  recentlyChangedJobs: z.boolean().optional(),
  postedOnLinkedin: z.boolean().optional(),
  salesNavUrl: z
    .string()
    .optional()
    .describe(
      'A pasted Sales Navigator people search URL (not a saved list). Replaces every search field.',
    ),
  ...PAID_SEARCH_RUN_FIELDS,
});

export const HarvestAccountsInputZodSchema = z.strictObject({
  search: z
    .string()
    .optional()
    .describe('Words in the company name or description; Boolean allowed'),
  headquarterLocations: texts('Cities or countries: "Pune", "India"'),
  excludeHeadquarterLocations: texts('Places to leave out'),
  industries: labels('LinkedIn industry names'),
  excludeIndustries: labels('LinkedIn industry names to leave out'),
  companyHeadcount: headcount,
  companyHeadcountGrowth: z
    .string()
    .optional()
    .describe('Percent over the last year, "min-max": "10-100"'),
  annualRevenue: z
    .string()
    .optional()
    .describe('Millions, "min-max;currency": "10-100;USD"'),
  departmentHeadcount: z
    .string()
    .optional()
    .describe('"min-max;Function": "10-100;Engineering"'),
  departmentHeadcountGrowth: z
    .string()
    .optional()
    .describe('Percent, "min-max;Function"'),
  jobOpportunities: z
    .enum(['HIRING_ON_LINKEDIN'])
    .optional()
    .describe('Only companies hiring on LinkedIn now'),
  ...PAID_SEARCH_RUN_FIELDS,
});
