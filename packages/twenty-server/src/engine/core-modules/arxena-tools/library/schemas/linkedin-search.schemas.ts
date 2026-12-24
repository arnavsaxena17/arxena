import { z } from 'zod';

import { SEARCH_RUN_FIELDS } from 'src/engine/core-modules/sourcing/search-tools/run-search-tool.util';

// Input of the LinkedIn search tools, one schema per seat and entity. Fields
// keep Unipile's own names and shapes, so a query is sent as the model wrote
// it; places, industries, companies and schools are names the server resolves.

const names = (description: string) =>
  z.array(z.string()).optional().describe(description);

const includeExclude = (description: string) =>
  z
    .strictObject({
      include: z.array(z.string()).optional(),
      exclude: z.array(z.string()).optional(),
    })
    .optional()
    .describe(description);

const range = (description: string) =>
  z
    .strictObject({ min: z.number().optional(), max: z.number().optional() })
    .optional()
    .describe(description);

const headcount = z
  .array(z.strictObject({ min: z.number(), max: z.number() }))
  .optional()
  .describe(
    "Employee bands, on LinkedIn's own edges: 1-10, 11-50, 51-200, 201-500, 501-1000, 1001-5000, 5001-10000, 10001 and up (max 1000000)",
  );

const seniorityLevel = z.enum([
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
]);

const seniority = z
  .strictObject({
    include: z.array(seniorityLevel).optional(),
    exclude: z.array(seniorityLevel).optional(),
  })
  .optional();

const priority = z
  .enum(['CAN_HAVE', 'MUST_HAVE', 'DOESNT_HAVE'])
  .optional()
  .describe('Default CAN_HAVE: any one of the CAN_HAVE entries is enough');

const scope = z
  .enum(['CURRENT', 'PAST', 'CURRENT_OR_PAST', 'PAST_NOT_CURRENT'])
  .optional();

const keywords = z
  .string()
  .optional()
  .describe(
    'Boolean text matched anywhere on the profile: UPPERCASE AND, OR, NOT, "phrases", parentheses',
  );

const companyKeywords = z
  .string()
  .optional()
  .describe('Words in the company name or description; Boolean allowed');

const searchUrl = z
  .string()
  .optional()
  .describe(
    'A search or list URL pasted from this LinkedIn product. Replaces every search field.',
  );

const accountId = z
  .string()
  .optional()
  .describe(
    "The LinkedIn account id the recruiter named for this search. Leave out to use the member's own account; never guess one.",
  );

export const LinkedinClassicPeopleInputZodSchema = z.strictObject({
  keywords,
  advanced_keywords: z
    .strictObject({
      title: z
        .string()
        .optional()
        .describe(
          'One current title: "Plant Head". No OR: LinkedIn then finds nobody. Run one search per title.',
        ),
      company: z.string().optional().describe('Company, Boolean allowed'),
      school: z.string().optional(),
      first_name: z.string().optional(),
      last_name: z.string().optional(),
    })
    .optional(),
  location: names('Place names: "Pune", "India"'),
  industry: names('LinkedIn industry names'),
  company: names('Current employer names'),
  past_company: names('Past employer names'),
  school: names('School names'),
  url: searchUrl,
  account_id: accountId,
  ...SEARCH_RUN_FIELDS,
});

export const LinkedinSalesNavigatorPeopleInputZodSchema = z.strictObject({
  keywords,
  role: includeExclude('Current job titles, one plain title per entry'),
  past_role: includeExclude('Past job titles'),
  location: includeExclude('Place names: "Pune", "India"'),
  industry: includeExclude('LinkedIn industry names'),
  company: includeExclude('Current employer names'),
  past_company: includeExclude('Past employer names'),
  function: includeExclude(
    'Function ids, from search_linkedin_parameters with parameterType DEPARTMENT',
  ),
  seniority,
  company_headcount: headcount,
  company_location: includeExclude("Employer's headquarters, as place names"),
  school: includeExclude('School names'),
  tenure: z
    .array(z.strictObject({ min: z.number(), max: z.number().optional() }))
    .optional()
    .describe(
      'Total years of experience, as bands: { min: 6, max: 10 }, or { min: 10 } for 10 and up',
    ),
  changed_jobs: z.boolean().optional().describe('Changed jobs in 90 days'),
  posted_on_linkedin: z.boolean().optional().describe('Posted in 30 days'),
  lead_lists: includeExclude(
    'Saved lead list ids, from search_linkedin_parameters with parameterType LEAD_LISTS',
  ),
  account_lists: includeExclude(
    'Saved account list ids, from search_linkedin_parameters with parameterType ACCOUNT_LISTS',
  ),
  url: searchUrl,
  account_id: accountId,
  ...SEARCH_RUN_FIELDS,
});

export const LinkedinRecruiterPeopleInputZodSchema = z.strictObject({
  keywords,
  role: z
    .array(z.strictObject({ keywords: z.string(), priority, scope }))
    .optional()
    .describe('Job titles; keywords takes a Boolean title string'),
  skills: z
    .array(z.strictObject({ keywords: z.string(), priority }))
    .optional(),
  company: z
    .array(z.strictObject({ keywords: z.string(), priority, scope }))
    .optional()
    .describe('Employer names'),
  location: z
    .array(
      z.strictObject({
        id: z.string().describe('The place name, e.g. "Pune"'),
        priority,
        scope: z
          .enum([
            'CURRENT',
            'OPEN_TO_RELOCATE_ONLY',
            'CURRENT_OR_OPEN_TO_RELOCATE',
          ])
          .optional(),
      }),
    )
    .optional(),
  industry: includeExclude('LinkedIn industry names'),
  seniority,
  company_headcount: headcount,
  tenure: range('Total years of experience'),
  graduation_year: range('Year of graduation'),
  spotlights: z
    .array(
      z.enum([
        'OPEN_TO_WORK',
        'ACTIVE_TALENT',
        'REDISCOVERED_CANDIDATES',
        'INTERNAL_CANDIDATES',
        'INTERESTED_IN_YOUR_COMPANY',
        'HAVE_COMPANY_CONNECTIONS',
      ]),
    )
    .optional(),
  url: searchUrl,
  account_id: accountId,
  ...SEARCH_RUN_FIELDS,
});

export const LinkedinClassicCompaniesInputZodSchema = z.strictObject({
  keywords: companyKeywords,
  industry: names('LinkedIn industry names'),
  location: names('Place names: "Pune", "India"'),
  headcount,
  has_job_offers: z.boolean().optional().describe('Hiring on LinkedIn now'),
  url: searchUrl,
  account_id: accountId,
  ...SEARCH_RUN_FIELDS,
});

const departmentRange = (description: string) =>
  z
    .strictObject({
      department: z
        .array(z.string())
        .describe(
          'Function ids, from search_linkedin_parameters with parameterType DEPARTMENT',
        ),
      min: z.number().optional(),
      max: z.number().optional(),
    })
    .optional()
    .describe(description);

export const LinkedinSalesNavigatorCompaniesInputZodSchema = z.strictObject({
  keywords: companyKeywords,
  industry: includeExclude('LinkedIn industry names'),
  location: includeExclude('Headquarters, as place names'),
  headcount,
  headcount_growth: range('Percent over the last year'),
  department_headcount: departmentRange('Employees in a function'),
  department_headcount_growth: departmentRange(
    'Percent growth of a function over the last year',
  ),
  annual_revenue: z
    .strictObject({
      currency: z.string().describe('"USD", "INR"'),
      min: z.number(),
      max: z.number(),
    })
    .optional()
    .describe('In millions'),
  has_job_offers: z.boolean().optional().describe('Hiring on LinkedIn now'),
  recent_activities: z
    .array(z.enum(['senior_leadership_changes', 'funding_events']))
    .optional(),
  account_lists: includeExclude(
    'Saved account list ids, from search_linkedin_parameters with parameterType ACCOUNT_LISTS',
  ),
  url: searchUrl,
  account_id: accountId,
  ...SEARCH_RUN_FIELDS,
});
