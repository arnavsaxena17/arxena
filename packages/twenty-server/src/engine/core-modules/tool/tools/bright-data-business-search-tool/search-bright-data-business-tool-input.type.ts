import { z } from 'zod';

export const SearchBrightDataBusinessToolInputZodSchema = z.object({
  entity: z
    .enum(['company', 'people'])
    .describe('company searches companies; people searches people'),
  mode: z
    .enum(['ludicrous', 'smart', 'instant'])
    .optional()
    .default('ludicrous')
    .describe(
      'Default ludicrous: a set described by attributes, planned into structured sharded queries, billed $0.002 per record. instant: one raw string. A website/domain (company) or LinkedIn URL is a lookup cut to the exact match; any other string is a probe of up to 25 rows. All rows are written to the project tab. smart is ignored',
    ),
  query: z
    .string()
    .optional()
    .describe(
      'Raw natural-language request; for mode instant a bare domain (stripe.com), a LinkedIn URL or a short literal. Ludicrous may be longer; instant max 200 characters. Not needed when filters is given',
    ),
  filters: z
    .record(z.string(), z.unknown())
    .optional()
    .describe(
      'Structured Bright Data filters, run as given instead of planning query: titles, excludeTitleWords, booleanTitleExpression, companyNames, skills, countryCodes, cities, industries, organizationTypes, fundingStages, sizeBuckets, foundedFrom, foundedTo, specialtiesAny',
    ),
  limit: z.number().min(1).max(1000).optional(),
  offset: z.number().min(0).optional(),
  view: z.enum(['full', 'summary', 'id_only']).optional().default('full'),
  projectId: z
    .string()
    .optional()
    .describe(
      'Required. The Outreach project whose tab receives every result. Defaults to the project the user is on; without one the search is refused',
    ),
  execute: z
    .boolean()
    .optional()
    .describe(
      'Ludicrous only. False or omitted runs the estimate (writes the sampled rows to the tab as probes). True fetches the project’s active estimate within maxBudgetUsd',
    ),
  maxBudgetUsd: z
    .number()
    .min(0.01)
    .max(10)
    .optional()
    .describe(
      'Ludicrous only. Spend cap in USD for the fetch, at most 10. Used with execute: true',
    ),
  targetCount: z
    .number()
    .min(1)
    .max(5000)
    .optional()
    .describe('Ludicrous only. Stop once this many relevant records are kept'),
  autoExecute: z
    .boolean()
    .optional()
    .describe(
      'Ludicrous only. Estimate and fetch in one call within maxBudgetUsd. Used by workflow steps, which cannot pause',
    ),
  industries: z
    .array(z.string())
    .max(8)
    .optional()
    .describe(
      'Company only. Exact LinkedIn industry labels from the industry-labels section, e.g. ["Glass, Ceramics and Concrete Manufacturing"]. When set, the planner must use them instead of guessing a broader label. Do not pass made-up categories such as Fintech.',
    ),
});

export type SearchBrightDataBusinessToolInput = z.infer<
  typeof SearchBrightDataBusinessToolInputZodSchema
>;
