import { z } from 'zod';

export const LINKEDIN_RESOLUTION_ORDERS = [
  'bright_data_first',
  'serp_first',
  'both',
] as const;

export type LinkedinResolutionOrder =
  (typeof LINKEDIN_RESOLUTION_ORDERS)[number];

// The switch the prompt states as policy. An explicit input wins; otherwise the
// deployment's LINKEDIN_RESOLUTION_ORDER decides, and bright_data_first is the
// cheap default because Bright Data finds a name-and-company hit that SERP
// alone misses.
export const resolveLinkedinResolutionOrder = (
  requested?: LinkedinResolutionOrder,
): LinkedinResolutionOrder => {
  if (requested !== undefined) {
    return requested;
  }

  const configured = process.env.LINKEDIN_RESOLUTION_ORDER?.trim();

  return LINKEDIN_RESOLUTION_ORDERS.includes(
    configured as LinkedinResolutionOrder,
  )
    ? (configured as LinkedinResolutionOrder)
    : 'bright_data_first';
};

// Maps the order onto the resolver's two existing flags, so the cost of an
// order is visible in one place instead of spread over the resolver.
export const linkedinResolutionFlags = (
  order: LinkedinResolutionOrder,
): { googleOnlyWhenBrightDataMisses: boolean; skipBrightData: boolean } => {
  switch (order) {
    case 'serp_first':
      // SERP only: no Bright Data spend at all
      return { googleOnlyWhenBrightDataMisses: true, skipBrightData: true };
    case 'both':
      // Both providers on every call, in parallel, at full cost
      return { googleOnlyWhenBrightDataMisses: false, skipBrightData: false };
    case 'bright_data_first':
    default:
      // Bright Data first; SERP only when it finds nobody
      return { googleOnlyWhenBrightDataMisses: true, skipBrightData: false };
  }
};

export const ResolveLinkedinUrlToolInputZodSchema = z.object({
  name: z
    .string()
    .min(1)
    .max(200)
    .describe('Full name as written, e.g. "Suresh N" or "Veeramani M P"'),
  company: z
    .string()
    .min(1)
    .max(200)
    .describe('Company the person is being resolved at, as the row states it'),
  alternateCompanies: z
    .array(z.string().min(1).max(200))
    .max(5)
    .optional()
    .default([])
    .describe(
      'Other names the company goes by (legal name, brand, parent). One lookup runs per name.',
    ),
  title: z
    .string()
    .max(200)
    .optional()
    .describe(
      'Role the person holds, e.g. "Purchase Lead". Used to disambiguate a common name.',
    ),
  order: z
    .enum(LINKEDIN_RESOLUTION_ORDERS)
    .optional()
    .describe(
      'Which provider runs, and in what order. bright_data_first pays for Bright Data and asks SERP only when it finds nobody: cheapest and the default. serp_first skips Bright Data entirely: also cheap, but misses people with no public web presence. both runs the two in parallel at full cost on every call: only when the brief justifies it.',
    ),
});

export type ResolveLinkedinUrlToolInput = z.infer<
  typeof ResolveLinkedinUrlToolInputZodSchema
>;
