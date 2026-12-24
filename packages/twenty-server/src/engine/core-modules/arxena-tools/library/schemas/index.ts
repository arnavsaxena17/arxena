import { type z } from 'zod';

import {
  HarvestAccountsInputZodSchema,
  HarvestLeadsInputZodSchema,
} from './harvest-search.schemas';
import {
  LinkedinClassicCompaniesInputZodSchema,
  LinkedinClassicPeopleInputZodSchema,
  LinkedinRecruiterPeopleInputZodSchema,
  LinkedinSalesNavigatorCompaniesInputZodSchema,
  LinkedinSalesNavigatorPeopleInputZodSchema,
} from './linkedin-search.schemas';

// The library's list-building search tools. ArxenaToolProvider validates
// against these and pages the handler through SourcingService.
export const LIBRARY_SEARCH_TOOL_SCHEMAS = {
  search_linkedin_classic_people: LinkedinClassicPeopleInputZodSchema,
  search_linkedin_sales_navigator_people:
    LinkedinSalesNavigatorPeopleInputZodSchema,
  search_linkedin_recruiter_people: LinkedinRecruiterPeopleInputZodSchema,
  search_linkedin_classic_companies: LinkedinClassicCompaniesInputZodSchema,
  search_linkedin_sales_navigator_companies:
    LinkedinSalesNavigatorCompaniesInputZodSchema,
  search_harvest_leads: HarvestLeadsInputZodSchema,
  search_harvest_accounts: HarvestAccountsInputZodSchema,
} satisfies Record<string, z.ZodObject>;

export type LibrarySearchToolName = keyof typeof LIBRARY_SEARCH_TOOL_SCHEMAS;

export const isLibrarySearchToolName = (
  toolName: string,
): toolName is LibrarySearchToolName =>
  Object.hasOwn(LIBRARY_SEARCH_TOOL_SCHEMAS, toolName);
