// The tools that source companies and people: search, profile fetch, scoring
// columns, the project tab reads and the sourcing ledger. They belong to the
// sourcing subagent only — the main agent delegates with run_subagent and never
// calls them itself, so they are excluded from its learn_tools, execute_tool
// and get_tool_catalog.
export const SOURCING_TOOL_NAMES: readonly string[] = [
  // Search
  'run_sourcing_query',
  'find_people_by_company',
  'search_apollo_people',
  'search_apollo_companies',
  'search_people_index',
  'search_companies_index',
  'search_wikidata_companies',
  'search_bright_data_business',
  'search_local_businesses',
  'search_local_businesses_nearby',
  'get_local_business_details',
  'autocomplete_local_businesses',
  'find_candidate_in_arxena_internal',
  // Profile fetch and identity
  'fetch_profiles',
  'resolve_linkedin_url',
  'write_linkedin_url',
  'resolve_company_from_raw_name',
  // Scoring and enrichment columns
  'preview_ai_column',
  'run_ai_column',
  'get_ai_column_run_status',
  'cancel_ai_column_run',
  'remove_ai_column',
  'preview_sample_message_column',
  // Project tab reads and export
  'read_project_people',
  'read_project_companies',
  'export_or_dedupe_project_tab',
  // Ledger and cost
  'get_sourcing_ledger',
  'get_project_costs',
];

export const SOURCING_TOOL_NAME_SET: ReadonlySet<string> = new Set(
  SOURCING_TOOL_NAMES,
);
