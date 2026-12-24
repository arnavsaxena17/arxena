import { type OutreachEntity } from 'src/engine/core-modules/outreach-command/rows/outreach-rows.types';

export type SourcingSearchToolSpec = {
  name: string;
  // The SOURCING_SOURCES key, so the brief's source pick and the budget apply
  sourceKey: string;
  // Absent when the tool takes entity as an argument
  entity?: OutreachEntity;
  // Kept in the saved cursor, so a query resumes with the tool that started it
  variant?: string;
  // library: defined in arxena-tools/library and run by ArxenaToolProvider.
  // native: defined in sourcing/search-tools and run by ActionToolProvider.
  definedIn: 'library' | 'native';
};

// Every tool that searches a database and writes the project tab, one per
// database, mode and entity whose fields differ. The subagent's grants, the
// source guard and query resuming all read this list.
export const SOURCING_SEARCH_TOOLS = [
  {
    name: 'search_naukri_resdex',
    sourceKey: 'naukri',
    entity: 'people',
    variant: 'resdex',
    definedIn: 'native',
  },
  {
    name: 'read_naukri_applicants',
    sourceKey: 'naukri',
    entity: 'people',
    variant: 'hiring',
    definedIn: 'native',
  },
  {
    name: 'search_linkedin_classic_people',
    sourceKey: 'linkedin',
    entity: 'people',
    variant: 'classic',
    definedIn: 'library',
  },
  {
    name: 'search_linkedin_sales_navigator_people',
    sourceKey: 'linkedin',
    entity: 'people',
    variant: 'sales_navigator',
    definedIn: 'library',
  },
  {
    name: 'search_linkedin_recruiter_people',
    sourceKey: 'linkedin',
    entity: 'people',
    variant: 'recruiter',
    definedIn: 'library',
  },
  {
    name: 'search_linkedin_classic_companies',
    sourceKey: 'linkedin',
    entity: 'company',
    variant: 'classic',
    definedIn: 'library',
  },
  {
    name: 'search_linkedin_sales_navigator_companies',
    sourceKey: 'linkedin',
    entity: 'company',
    variant: 'sales_navigator',
    definedIn: 'library',
  },
  {
    name: 'search_harvest_leads',
    sourceKey: 'harvest',
    entity: 'people',
    definedIn: 'library',
  },
  {
    name: 'search_harvest_accounts',
    sourceKey: 'harvest',
    entity: 'company',
    definedIn: 'library',
  },
  {
    name: 'search_bright_data_people',
    sourceKey: 'bright-data',
    entity: 'people',
    variant: 'filters',
    definedIn: 'native',
  },
  {
    name: 'search_bright_data_companies',
    sourceKey: 'bright-data',
    entity: 'company',
    variant: 'filters',
    definedIn: 'native',
  },
  {
    name: 'lookup_bright_data',
    sourceKey: 'bright-data',
    variant: 'instant',
    definedIn: 'native',
  },
  { name: 'search_google_list', sourceKey: 'serp', definedIn: 'native' },
  { name: 'search_web_list', sourceKey: 'web-llm', definedIn: 'native' },
] as const satisfies readonly SourcingSearchToolSpec[];

export type SourcingSearchToolName =
  (typeof SOURCING_SEARCH_TOOLS)[number]['name'];

export const SOURCING_SEARCH_TOOL_NAMES: readonly SourcingSearchToolName[] =
  SOURCING_SEARCH_TOOLS.map((spec) => spec.name);

export const findSourcingSearchTool = (
  name: string,
): SourcingSearchToolSpec | undefined =>
  SOURCING_SEARCH_TOOLS.find((spec) => spec.name === name);

// The tool a saved query belongs to. A LinkedIn query saved from a pasted URL
// has no variant, so any tool of that source and entity may resume it.
export const searchToolMatches = (
  spec: Pick<SourcingSearchToolSpec, 'sourceKey' | 'entity' | 'variant'>,
  saved: { source: string; entity: OutreachEntity; variant?: string },
): boolean =>
  spec.sourceKey === saved.source &&
  (spec.entity === undefined || spec.entity === saved.entity) &&
  (spec.variant === undefined ||
    saved.variant === undefined ||
    spec.variant === saved.variant);
