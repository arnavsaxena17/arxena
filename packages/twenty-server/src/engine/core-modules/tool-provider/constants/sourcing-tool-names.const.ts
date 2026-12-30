import { SEARCH_LINKEDIN_PARAMETERS_TOOL_NAME } from 'src/engine/core-modules/arxena-tools/constants/arxena-tool-names.const';
import { SOURCING_SEARCH_TOOL_NAMES } from 'src/engine/core-modules/sourcing/constants/sourcing-search-tools.const';

export const NAUKRI_MFA_TOOL_NAMES: readonly string[] = [
  'start_naukri_mfa_login',
  'check_naukri_mfa_login',
];

// The tools that source companies and people: search, profile fetch, scoring
// columns, the project tab reads and the sourcing ledger. The sourcing subagent
// starts with all of them.
export const SOURCING_TOOL_NAMES: readonly string[] = [
  ...NAUKRI_MFA_TOOL_NAMES,
  // Search
  ...SOURCING_SEARCH_TOOL_NAMES,
  // Finds saved lead and account lists, and the names LinkedIn knows
  SEARCH_LINKEDIN_PARAMETERS_TOOL_NAME,
  'open_passed_profiles',
  'rejudge_project_people',
  'merge_project_people',
  'map_target_seats',
  'expand_job_title_keywords',
  'find_people_by_company',
  // 'search_apollo_people',
  // 'search_apollo_companies',
  // 'search_people_index',
  'search_companies_index',
  // 'search_wikidata_companies',
  // 'search_bright_data_business',
  'local_businesses',
  // Native logic functions exposed as AI tools (app_<name>) for city coverage
  'app_plan_local_business_city_coverage',
  'app_fetch_and_upsert_local_businesses',
  'find_candidate_in_arxena_internal',
  // Profile fetch and identity
  'fetch_linkedin_profiles',
  'save_naukri_profile',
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

// Status questions the main agent answers itself. get_sourcing_ledger is not
// here: despite its name it also saves the brief and the spend caps.
const MAIN_AGENT_READ_TOOL_NAMES: readonly string[] = [
  'read_project_people',
  'read_project_companies',
  'get_ai_column_run_status',
  'get_project_costs',
];

// Excluded from the main agent's learn_tools, execute_tool and
// get_tool_catalog: it delegates these with run_subagent
export const SUBAGENT_ONLY_TOOL_NAME_SET: ReadonlySet<string> = new Set(
  SOURCING_TOOL_NAMES.filter(
    (toolName) => !MAIN_AGENT_READ_TOOL_NAMES.includes(toolName),
  ),
);
