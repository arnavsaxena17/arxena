import {
  RESOLVE_COMPANY_FROM_RAW_NAME_TOOL_NAME,
  SEARCH_APOLLO_COMPANIES_TOOL_NAME,
  SEARCH_APOLLO_PEOPLE_TOOL_NAME,
  SEARCH_BRIGHT_DATA_BUSINESS_TOOL_NAME,
  SEARCH_COMPANIES_INDEX_TOOL_NAME,
  SEARCH_EXA_APP_TOOL_NAME,
  SEARCH_LINKEDIN_CLASSIC_JOBS_TOOL_NAME,
  SEARCH_LINKEDIN_PARAMETERS_TOOL_NAME,
  SEARCH_PEOPLE_INDEX_TOOL_NAME,
  SEARCH_SERP_TOOL_NAME,
  SEARCH_WIKIDATA_COMPANIES_TOOL_NAME,
} from 'src/engine/core-modules/arxena-tools/constants/arxena-tool-names.const';
import { SOURCING_SEARCH_TOOLS } from 'src/engine/core-modules/sourcing/constants/sourcing-search-tools.const';

export type SourcingSource = {
  key: string;
  label: string;
  // Every tool that reads this source, so the brief's pick and the budget
  // see each call
  toolNames: readonly string[];
};

const searchToolsOf = (sourceKey: string): string[] =>
  SOURCING_SEARCH_TOOLS.filter((tool) => tool.sourceKey === sourceKey).map(
    (tool) => tool.name,
  );

// One entry per sourcing provider. How to use each one is in its section of
// the sourcing skill (contents/sourcing-<part>.md).
export const SOURCING_SOURCES: readonly SourcingSource[] = [
  {
    key: 'bright-data',
    label: 'Bright Data',
    toolNames: [
      ...searchToolsOf('bright-data'),
      SEARCH_BRIGHT_DATA_BUSINESS_TOOL_NAME,
    ],
  },
  {
    key: 'serp',
    label: 'Google SERP',
    toolNames: [...searchToolsOf('serp'), SEARCH_SERP_TOOL_NAME],
  },
  {
    key: 'web-llm',
    label: 'LLM web search',
    toolNames: searchToolsOf('web-llm'),
  },
  {
    key: 'linkedin',
    label: 'LinkedIn / Unipile',
    toolNames: [
      ...searchToolsOf('linkedin'),
      SEARCH_LINKEDIN_PARAMETERS_TOOL_NAME,
      SEARCH_LINKEDIN_CLASSIC_JOBS_TOOL_NAME,
      'search_linkedin_posts',
      'list_linkedin_relations',
    ],
  },
  {
    key: 'harvest',
    label: 'Harvest',
    toolNames: searchToolsOf('harvest'),
  },
  {
    key: 'apollo',
    label: 'Apollo',
    toolNames: [
      SEARCH_APOLLO_PEOPLE_TOOL_NAME,
      SEARCH_APOLLO_COMPANIES_TOOL_NAME,
      'fetch_contacts_from_apollo',
    ],
  },
  { key: 'exa', label: 'Exa', toolNames: [SEARCH_EXA_APP_TOOL_NAME] },
  {
    key: 'wikidata',
    label: 'Wikidata',
    toolNames: [SEARCH_WIKIDATA_COMPANIES_TOOL_NAME],
  },
  {
    key: 'internal-index',
    label: 'Internal index',
    toolNames: [
      SEARCH_PEOPLE_INDEX_TOOL_NAME,
      SEARCH_COMPANIES_INDEX_TOOL_NAME,
      'search_org_charts_by_country',
      'search_org_charts_by_function',
    ],
  },
  { key: 'google-maps', label: 'Google Maps', toolNames: [] },
  {
    key: 'raw-name-resolver',
    label: 'Raw → std name',
    toolNames: [RESOLVE_COMPANY_FROM_RAW_NAME_TOOL_NAME],
  },
  {
    key: 'naukri',
    label: 'Naukri',
    toolNames: [...searchToolsOf('naukri'), 'save_naukri_profile'],
  },
];
