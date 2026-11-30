import {
  getDisabledSearchToolNames,
  isSearchToolEnabled,
  type SearchToolsConfig,
} from 'src/engine/core-modules/arxena-tools/utils/search-tools-config';
import { type TwentyConfigService } from 'src/engine/core-modules/twenty-config/twenty-config.service';

export {
  SEARCH_APOLLO_COMPANIES_TOOL_NAME,
  SEARCH_APOLLO_PEOPLE_TOOL_NAME,
  SEARCH_BRIGHT_DATA_BUSINESS_TOOL_NAME,
  SEARCH_COMPANIES_INDEX_TOOL_NAME,
  SEARCH_EXA_APP_TOOL_NAME,
  SEARCH_FIND_CANDIDATE_INTERNAL_TOOL_NAME,
  SEARCH_PEOPLE_INDEX_TOOL_NAME,
  SEARCH_SERP_TOOL_NAME,
  SEARCH_WIKIDATA_COMPANIES_TOOL_NAME,
  buildExcludedToolNamesSet,
  filterSearchSkillContent,
  getAgentHiddenSearchToolNames,
  getDisabledSearchToolNames,
  SOURCING_QUERY_SUPERSEDED_TOOL_NAMES,
  isSearchToolEnabled,
} from 'src/engine/core-modules/arxena-tools/utils/search-tools-config';
export type { SearchToolsConfig } from 'src/engine/core-modules/arxena-tools/utils/search-tools-config';

/** @deprecated Use SearchToolsConfig */
export type SearchApolloToolsConfig = SearchToolsConfig;

const hasConfiguredKey = (value: unknown): boolean =>
  typeof value === 'string' && value.trim().length > 0;

export const resolveSearchToolsConfig = (
  twentyConfigService: TwentyConfigService,
): SearchToolsConfig => ({
  isSearchApolloPeopleEnabled:
    twentyConfigService.get('IS_SEARCH_APOLLO_PEOPLE_ENABLED') !== false,
  isSearchApolloCompaniesEnabled:
    twentyConfigService.get('IS_SEARCH_APOLLO_COMPANIES_ENABLED') !== false,
  isSearchPeopleIndexEnabled:
    twentyConfigService.get('IS_SEARCH_PEOPLE_INDEX_ENABLED') !== false,
  isSearchFindCandidateInternalEnabled:
    twentyConfigService.get('IS_SEARCH_FIND_CANDIDATE_INTERNAL_ENABLED') !==
    false,
  // Opt-in: Exa is not part of run_sourcing_query yet
  isSearchExaEnabled: twentyConfigService.get('IS_SEARCH_EXA_ENABLED') === true,
  isSearchSerpEnabled:
    twentyConfigService.get('IS_SEARCH_SERP_ENABLED') !== false,
  isSearchCompaniesIndexEnabled:
    twentyConfigService.get('IS_SEARCH_COMPANIES_INDEX_ENABLED') !== false,
  isSearchWikidataCompaniesEnabled:
    twentyConfigService.get('IS_SEARCH_WIKIDATA_COMPANIES_ENABLED') !== false,
  // No key means every Bright Data call would fail, so treat it as disabled.
  isSearchBrightDataEnabled:
    twentyConfigService.get('IS_SEARCH_BRIGHT_DATA_ENABLED') !== false &&
    hasConfiguredKey(twentyConfigService.get('BRIGHT_DATA_API_KEY')),
});

/** @deprecated Use resolveSearchToolsConfig */
export const resolveSearchApolloToolsConfig = resolveSearchToolsConfig;

/** @deprecated Use getDisabledSearchToolNames */
export const getDisabledSearchApolloToolNames = getDisabledSearchToolNames;

/** @deprecated Use isSearchToolEnabled */
export const isSearchApolloToolEnabled = isSearchToolEnabled;
