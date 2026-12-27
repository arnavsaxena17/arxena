import { Injectable, Logger } from '@nestjs/common';
import { createHash } from 'crypto';
import { LinkedinUnipileEstimateAccountService } from 'src/engine/core-modules/arx-chat/services/linkedin-unipile-estimate-account.service';
import { LinkedinUnipileSessionService } from 'src/engine/core-modules/arx-chat/services/linkedin-unipile-session.service';
import { resolveEffectiveLinkedinSearchType } from 'src/engine/core-modules/arx-chat/utils/resolve-effective-linkedin-search-type.util';
import { CandidateAvatarStorageService } from 'src/engine/core-modules/candidate-avatar/services/candidate-avatar-storage.service';
import { OrgChartIntentService } from 'src/engine/core-modules/candidate-search/services/org-chart-intent.service';
import { LinkedInRecruiterPeopleTransformerService } from 'src/engine/core-modules/candidate-data-sources/services/data-sources/linkedin-recruiter-people-transformer.service';
import {
  LinkedInSearchTransformerService,
  type CandidateTableRow,
} from 'src/engine/core-modules/candidate-data-sources/services/data-sources/linkedin-search-transformer.service';
import { OrgChartProgressRedisService } from 'src/engine/core-modules/candidate-sourcing/services/orgchart-progress-redis.service';
import { EnvironmentService } from 'src/engine/core-modules/environment/environment.service';
import type { LinkedInSearchResult } from 'src/engine/core-modules/linkedin-search/types/linkedin-search-response.type';
import { OrgChartLinkedInScopeRequiredError } from 'src/engine/core-modules/org-chart/errors/orgchart-linkedin-scope-required.error';
import { OrgChartProfileDataSourceMapperService } from 'src/engine/core-modules/org-chart/services/org-chart-profile-data-source-mapper.service';
import { OrgChartCacheService } from 'src/engine/core-modules/org-chart/services/orgchart-cache.service';
import { OrgChartS3Service } from 'src/engine/core-modules/org-chart/services/orgchart-s3.service';
import { OrgchartCancelRegistryService } from 'src/engine/core-modules/org-chart/services/orgchart-cancel-registry.service';
import { PythonOrgChartService } from 'src/engine/core-modules/org-chart/services/python-org-chart.service';
import type { OrgChartLinkedinCandidateSource } from 'src/engine/core-modules/org-chart/types/orgchart-linkedin-candidate-source.type';
import type { OrgChartUnipileRawSearchPayload } from 'src/engine/core-modules/org-chart/types/orgchart-unipile-raw-search.types';
import { applyOrgChartCompanyMetadata } from 'src/engine/core-modules/org-chart/utils/apply-org-chart-company-metadata.util';
import { mergeOrgChartCompanyTenureOntoOrgChartData } from 'src/engine/core-modules/org-chart/utils/merge-orgchart-company-tenure.util';
import {
  extractUnipileProfileFieldsFromSearchRow,
  mergeOrgChartUnipileProfileFieldsOntoOrgChartData,
  type OrgChartUnipileProfileFields,
} from 'src/engine/core-modules/org-chart/utils/merge-orgchart-unipile-profile-fields.util';
import {
  applyApolloOnlyNodeLockState,
  assignApolloPublicSlugToAllPersonSlots,
  backfillUnmappedLinkedInSlotsWithApolloSlug,
  mergeContactAvailabilityOntoOrgChartData,
  mergeContactAvailabilityOntoOrgChartDataByPersonId,
  mergeProfileSourceSlugsOntoOrgChartData,
  normalizeOrgChartLinkedinUrlKey,
  ORGCHART_DATA_SOURCE_SLUG_APOLLO,
  readProviderContactHintsFromSearchRow,
  type OrgChartNodeContactAvailability,
} from 'src/engine/core-modules/org-chart/utils/merge-orgchart-profile-source-slugs.util';
import {
  filterOrgChartCandidatesByCountryAndFunctionRoot,
  hasMeaningfulOrgChartFunctionRootFilter,
} from 'src/engine/core-modules/org-chart/utils/orgchart-filter.util';
import {
  computeOrgChartLinkedInMaxPages,
  computeOrgChartLinkedInSearchPlan,
  getOrgChartLinkedInMaxCandidates,
  getOrgChartUnipileUnlimitedMaxCandidatesPerShard,
  hasOrgChartLinkedInSubsetScopeFilter,
  ORGCHART_UNIPILE_UNLIMITED_OVERALL_MAX_CANDIDATES,
  randomOrgChartUnipileUnlimitedRequestDelayMs,
} from 'src/engine/core-modules/org-chart/utils/orgchart-linkedin-scope.util';
import { filterOrgChartCandidatesByNodeStdLabels } from 'src/engine/core-modules/org-chart/utils/orgchart-node-scope-filter.util';
import {
  normalizeCountry,
  normalizeFunctionRoot,
} from 'src/engine/core-modules/org-chart/utils/orgchart-normalization.util';
import { OrgChartData } from 'twenty-shared';
import {
  applyAsOfSnapshotToCandidates,
  applyEntireCompanyExperienceTitlesToCandidates,
  companyTenureFromDerivedExperience,
} from 'src/engine/core-modules/org-chart/utils/orgchart-asof-snapshot.util';
import { extractLinkedinProfileUrlFromOrgChartCandidateRow } from 'src/engine/core-modules/org-chart/utils/orgchart-candidate-linkedin-url.util';
import { WorkspaceQueryService } from '../../workspace-modifications/workspace-modifications.service';
import { expandStrategiesWithOrgchartUnipileShards } from 'src/engine/core-modules/candidate-search/utils/apply-orgchart-unipile-shard.util';
import type { PeopleSearchStrategyResult } from 'src/engine/core-modules/candidate-search/utils/extract-strategies.util';
import { LinkedinParameterResolver } from 'src/engine/core-modules/candidate-search/utils/linkedin-parameter-resolver.util';
import { mergeFilters } from 'src/engine/core-modules/candidate-search/utils/org-chart-filters-merge.util';
import { constructSearchParamKey } from 'src/engine/core-modules/candidate-search/utils/search-parameter.utils';
import { buildTitleTaxonomyResolvedIntent } from 'src/engine/core-modules/candidate-search/utils/title-taxonomy-resolved-intent.util';
import { CandidateSearchBaseService } from 'src/engine/core-modules/candidate-search/services/candidate-search-base.service';
import {
  OrgchartLinkedInQueryRouterService,
  type OrgchartQueryGeneratorPreference,
} from 'src/engine/core-modules/candidate-search/services/orgchart-linkedin-query-router.service';
import {
  OrgChartIncrementalBuildCacheService,
  type OrgchartUnipileUnlimitedProgress,
} from 'src/engine/core-modules/org-chart/services/orgchart-incremental-build-cache.service';
import { OrgchartUnipileShardPlannerService } from 'src/engine/core-modules/candidate-search/services/orgchart-unipile-shard-planner.service';
import { SearchExecutionService } from 'src/engine/core-modules/candidate-search/services/search-execution.service';

type OrgChartCandidateInput = CandidateTableRow | Record<string, unknown>;

type StandardizedOrgChartPerson = {
  full_name: string;
  job_title: string;
  job_company_linkedin_url: string;
  job_company_id: string;
  job_company_name: string;
  industry: string;
  country: string;
  job_company_website: string;
  linkedin_url: string;
  facebook_url: string;
  twitter_url: string;
  gender: string;
  location_country: string;
  location_region: string;
  location_locality: string;
  location_metro: string;
  location_name: string;
  inferred_salary: string;
  inferred_years_experience: string;
  emails: string;
  phone_numbers: string;
  profile_picture_url: string;
  id: string;
  network_distance?: string;
  shared_connections_count?: number;
  premium?: boolean;
  verified?: boolean;
  open_profile?: boolean;
  followers_count?: number;
  connections_count?: number;
};

type SearchExecutionResult = {
  itemCount: number;
  searchResults: unknown;
  transformedCandidates?: unknown[];
  searchMetadata?: unknown;
  validationResults?: unknown[];
  overallValidation?: unknown;
  error?: { message: string; code?: string; details?: string };
};

@Injectable()
export class OrgChartSearchService {
  private readonly logger = new Logger(OrgChartSearchService.name);

  constructor(
    private readonly orgChartProgressRedisService: OrgChartProgressRedisService,
    private readonly searchExecutionService: SearchExecutionService,
    private readonly linkedinParameterResolver: LinkedinParameterResolver,
    private readonly candidateSearchBaseService: CandidateSearchBaseService,
    private readonly orgchartLinkedInQueryRouterService: OrgchartLinkedInQueryRouterService,
    private readonly pythonOrgChartService: PythonOrgChartService,
    private readonly orgchartCancelRegistry: OrgchartCancelRegistryService,
    private readonly workspaceQueryService: WorkspaceQueryService,
    private readonly orgChartCacheService: OrgChartCacheService,
    private readonly orgChartS3Service: OrgChartS3Service,
    private readonly orgChartIntentService: OrgChartIntentService,
    private readonly orgChartProfileDataSourceMapperService: OrgChartProfileDataSourceMapperService,
    private readonly candidateAvatarStorageService: CandidateAvatarStorageService,
    private readonly linkedinUnipileSessionService: LinkedinUnipileSessionService,
    private readonly linkedinUnipileEstimateAccountService: LinkedinUnipileEstimateAccountService,
    private readonly environmentService: EnvironmentService,
    private readonly linkedinSearchResultTransformer: LinkedInSearchTransformerService,
    private readonly linkedinRecruiterPeopleTransformer: LinkedInRecruiterPeopleTransformerService,
    private readonly orgchartUnipileShardPlannerService: OrgchartUnipileShardPlannerService,
    private readonly orgChartIncrementalBuildCache: OrgChartIncrementalBuildCacheService,
  ) {}

  /**
   * Lightweight helper for org-chart integrations:
   * Given a natural-language requirement (built from company + mode),
   * execute a LinkedIn people search and return transformed candidates.
   */
  async runOrgchartLinkedInSearch(
    rawQuery: string,
    cleanedQuery: string,
    searchType: 'classic' | 'sales_navigator' | 'recruiter',
    apiToken: string,
    sendEvent?: (event: string, data: unknown) => void,
    options?: {
      mode?: string;
      companyName?: string;
      companyNames?: string[];
      companyId?: string;
      requestId?: string;
      jobTitles?: string[];
      country?: string;
      functionRoot?: string;
      /** Canonical LinkedIn company URL for Python org-chart (e.g. https://www.linkedin.com/company/briskpe/) */
      linkedinCompanyUrl?: string;
      /** Unipile LinkedIn account id (same as linkedin-search ?account_id); profile/env resolved in getLinkedInAccountId */
      linkedinUnipileAccountId?: string;
      /** Natural-language business division query; triggers structured LLM + keyword strategy */
      businessDivisionRawQuery?: string;
      /** When true, run validated/scored multi-page search (LLM). Default false (fast path). */
      validateAndScoreLinkedInResults?: boolean;
      /** Prefer Python (default) deterministic query gen vs multi-agent LLM. */
      queryGenerator?: OrgchartQueryGeneratorPreference;
      /** Org-chart node scope (current_node / selected_nodes): filter results to this standardized function. */
      stdFunction?: string;
      /** Org-chart node scope: filter results to this standardized grade. */
      stdGrade?: string;
      /** `selected_nodes` only: each selected org-chart node’s std labels; results must match any scope (OR). */
      selectedNodeStdScopes?: Array<{
        stdFunction?: string;
        stdGrade?: string;
      }>;
      linkedinLocationId?: string;
      linkedinLocationName?: string;
      linkedinCompanyParameterId?: string;
      /** Multiple LinkedIn company facet ids (super-impose multi-company). Takes precedence over singular id. */
      linkedinCompanyParameterIds?: string[];
      /** Pre-computed boolean keyword clause (e.g. super-impose mergedKeywords). */
      linkedinKeywords?: string;
      /** Pre-computed current-title boolean (e.g. super-impose mergedJobTitle → role.include). */
      linkedinJobTitle?: string;
      /** When true, counts as a LinkedIn subset scope filter for threshold gating. */
      leadershipOnly?: boolean;
      /**
       * Fetch beyond the normal ~1000 cap via LLM location/facet shards (2500 per
       * shard, slow 30–120s pacing). Bypasses scopeRequired.
       */
      unlimited?: boolean;
      industry?: string;
    },
  ): Promise<{
    items: unknown[];
    itemCount: number;
    isCached?: boolean;
    cacheSource?: 'none' | 'function_grade';
    orgChart?: OrgChartData;
    functionGradeCacheMeta?: {
      strategyCap: number;
      keywordsHash: string;
      functionRoot: string;
      country: string;
    };
    /** Merged filters after business-division LLM (for org-chart build) */
    effectiveCountry?: string;
    effectiveFunctionRoot?: string;
    strategyResults: Array<{
      strategy: PeopleSearchStrategyResult;
      result: SearchExecutionResult | null;
    }>;
  }> {
    const searchCategory: 'people' = 'people';
    const searchParamKey = constructSearchParamKey(searchType, searchCategory);
    const parameterKey = searchParamKey;

    const requirement = cleanedQuery || rawQuery;

    const mode = options?.mode;
    const primaryCompanyName = options?.companyName?.trim() || '';
    const companyNames =
      options?.companyNames?.map((name) => name.trim()).filter(Boolean) ?? [];
    const primaryCompanyId = options?.companyId?.trim() || '';
    const requestId = options?.requestId;
    const rawCountryFromOptions = options?.country?.trim() || '';
    const rawFunctionFromOptions = options?.functionRoot?.trim() || '';
    let country =
      rawCountryFromOptions.toLowerCase() === 'global'
        ? ''
        : rawCountryFromOptions;
    let functionRoot = rawFunctionFromOptions;
    const linkedinLocationId = options?.linkedinLocationId?.trim() || '';
    const linkedinLocationName = options?.linkedinLocationName?.trim() || '';
    const linkedinCompanyParameterIds = (
      options?.linkedinCompanyParameterIds?.length
        ? options.linkedinCompanyParameterIds
        : options?.linkedinCompanyParameterId
          ? [options.linkedinCompanyParameterId]
          : []
    )
      .map((id) => id.trim())
      .filter(Boolean);
    if (!country && linkedinLocationName) {
      country = linkedinLocationName;
    }

    const businessDivisionRaw = options?.businessDivisionRawQuery?.trim();
    if (businessDivisionRaw && !primaryCompanyName) {
      throw new Error(
        'businessDivisionRawQuery requires companyName on the org chart request',
      );
    }

    let workspaceMemberId: string | undefined;
    try {
      const authContext =
        await this.workspaceQueryService.accessTokenService.validateToken(
          apiToken,
        );
      workspaceMemberId = authContext.workspaceMemberId;
    } catch {
      this.logger.warn(
        'Unable to resolve workspace member id for orgchart progress events',
      );
    }

    const emitProgress = async (
      event: string,
      data: Record<string, unknown>,
    ): Promise<boolean | void> => {
      if (
        requestId &&
        (await this.orgchartCancelRegistry.isCancelled(requestId))
      ) {
        return false;
      }
      sendEvent?.(event, data);

      if (!workspaceMemberId) {
        return;
      }

      void this.orgChartProgressRedisService.publish(workspaceMemberId, {
        event,
        requestId,
        mode,
        searchType,
        companyName: primaryCompanyName,
        data,
      });
    };

    const emitProgressSync = (
      event: string,
      data: Record<string, unknown>,
    ): boolean | void => {
      void emitProgress(event, data);
    };

    await emitProgress('status', {
      message: `Starting org chart search for ${primaryCompanyName || 'company'}...`,
    });
    let businessDivisionEffective:
      | { effectiveCountry?: string; effectiveFunctionRoot?: string }
      | undefined;
    let businessDivisionLinkedinKeywords: string | undefined;

    if (businessDivisionRaw && primaryCompanyName) {
      const bdContext = await this.resolveBusinessDivisionLinkedInContext({
        apiToken,
        businessDivisionRaw,
        primaryCompanyName,
        rawCountryFromOptions,
        rawFunctionFromOptions,
        requirement,
        queryGenerator: options?.queryGenerator,
        sendEvent,
        onBeforeParse: async () => {
          await emitProgress('status', {
            message: 'Parsing business division query...',
          });
        },
        enrichSendEvent: (event, data) => {
          void emitProgress(event, data);
        },
      });
      country = bdContext.country;
      functionRoot = bdContext.functionRoot;
      businessDivisionLinkedinKeywords =
        bdContext.businessDivisionLinkedinKeywords;
      businessDivisionEffective = bdContext.businessDivisionEffective;
    }

    const hasAdditionalFilters =
      !!country ||
      hasMeaningfulOrgChartFunctionRootFilter(functionRoot) ||
      !!linkedinLocationId ||
      options?.leadershipOnly === true;

    const hasSubsetScopeFilters = hasOrgChartLinkedInSubsetScopeFilter(
      country,
      functionRoot,
      linkedinLocationId,
      options?.leadershipOnly,
    );

    const isAllPeopleInCompanyMode =
      searchType === 'classic' &&
      !!primaryCompanyName &&
      mode === 'entire_company' &&
      !hasAdditionalFilters &&
      !businessDivisionRaw;

    if (
      mode === 'function_grade' &&
      searchType === 'classic' &&
      !!primaryCompanyName
    ) {
      const cachedCandidateList =
        await this.orgChartCacheService.getCachedCompanyCandidateList({
          companyName: primaryCompanyName,
          companyId: primaryCompanyId,
          mode: 'entire_company',
          searchType,
        });

      if (
        cachedCandidateList?.items &&
        Array.isArray(cachedCandidateList.items)
      ) {
        const filteredItems = filterOrgChartCandidatesByCountryAndFunctionRoot(
          cachedCandidateList.items,
          country,
          functionRoot,
        );

        this.logger.log(
          `OrgchartLinkedInSearch: reusing full-company candidate list cache for function-grade search (company="${primaryCompanyName}", functionRoot="${functionRoot}", country="${rawCountryFromOptions || 'global'}") with ${filteredItems.length} candidates after filters.`,
        );

        await emitProgress('complete', {
          message: `Loaded cached org chart people search with ${filteredItems.length} candidates (from full-company cache).`,
          itemCount: filteredItems.length,
          strategyCount: 0,
          isCached: true,
        });

        return {
          items: filteredItems,
          itemCount: filteredItems.length,
          isCached: true,
          cacheSource: 'function_grade',
          orgChart: undefined,
          functionGradeCacheMeta: undefined,
          strategyResults: [],
        };
      }
    }

    return this.linkedinUnipileSessionService.withLinkedinSession(
      apiToken,
      options?.linkedinUnipileAccountId,
      async (linkedinSession) => {
        const effectiveSearchType = resolveEffectiveLinkedinSearchType(
          searchType,
          linkedinSession,
          this.environmentService.get('LINKEDIN_UNIPILE_INFER_SEARCH_TYPE'),
        );

        const routerOutcome =
          await this.orgchartLinkedInQueryRouterService.buildOrgchartLinkedInStrategies(
            {
              rawQuery,
              cleanedQuery,
              requirement,
              searchType: effectiveSearchType,
              mode,
              primaryCompanyName,
              companyNames: companyNames.length > 0 ? companyNames : undefined,
              jobTitles: options?.jobTitles,
              country,
              functionRoot,
              stdFunction: options?.stdFunction,
              stdGrade: options?.stdGrade,
              selectedNodeStdScopes: options?.selectedNodeStdScopes,
              businessDivisionLinkedinKeywords,
              isAllPeopleInCompanyMode,
              apiToken,
              queryGenerator: options?.queryGenerator,
              sendEvent,
              linkedinCompanyIds:
                linkedinCompanyParameterIds.length > 0
                  ? linkedinCompanyParameterIds
                  : undefined,
              linkedinLocationIds: linkedinLocationId
                ? [linkedinLocationId]
                : undefined,
              linkedinCompanyDisplay:
                linkedinCompanyParameterIds.length > 0
                  ? linkedinCompanyParameterIds.map((id, index) => ({
                      id,
                      title: companyNames[index] || primaryCompanyName || id,
                    }))
                  : undefined,
              linkedinLocationDisplay: linkedinLocationId
                ? [
                    {
                      id: linkedinLocationId,
                      title: linkedinLocationName || linkedinLocationId,
                    },
                  ]
                : undefined,
              linkedinKeywords: options?.linkedinKeywords,
              linkedinJobTitle: options?.linkedinJobTitle,
            },
          );
        const strategies = routerOutcome.strategies;
        const parsedJobDescription = routerOutcome.parsedJobDescription;
        console.log('Total number of strategies created ::', strategies.length);
        const shouldPreResolveOrgchartStrategies =
          (!!businessDivisionLinkedinKeywords && !!primaryCompanyName) ||
          isAllPeopleInCompanyMode ||
          strategies.length > 0;

        this.logStrategies(strategies);

        const strategyResults: Array<{
          strategy: PeopleSearchStrategyResult;
          result: SearchExecutionResult | null;
        }> = [];

        const configuredMaxStrategiesRaw = process.env.ORGCHART_MAX_STRATEGIES;
        const configuredMaxStrategiesParsed =
          configuredMaxStrategiesRaw !== undefined
            ? Number.parseInt(configuredMaxStrategiesRaw, 10)
            : NaN;
        const maxStrategiesToRun =
          Number.isFinite(configuredMaxStrategiesParsed) &&
          configuredMaxStrategiesParsed > 0
            ? configuredMaxStrategiesParsed
            : 1;
        const strategiesToRun =
          strategies.length > 0 ? strategies.slice(0, maxStrategiesToRun) : [];

        this.logger.log(
          `OrgchartLinkedInSearch: strategy execution cap=${maxStrategiesToRun}, extracted=${strategies.length}, executing=${strategiesToRun.length}`,
        );

        const isFunctionGradeMode = mode === 'function_grade';
        const normalizedFunctionRoot = normalizeFunctionRoot(functionRoot);
        const normalizedCountry = normalizeCountry(country);
        const keywordsHash =
          this.buildFunctionGradeKeywordsHash(strategiesToRun);

        if (
          isFunctionGradeMode &&
          primaryCompanyName &&
          normalizedFunctionRoot
        ) {
          const cachedFunctionGrade =
            await this.orgChartCacheService.getCachedFunctionGradeSearch({
              companyName: primaryCompanyName,
              companyId: primaryCompanyId,
              functionRoot: normalizedFunctionRoot,
              country: normalizedCountry,
              searchType: effectiveSearchType,
              strategyCap: maxStrategiesToRun,
              keywordsHash,
            });

          if (cachedFunctionGrade) {
            this.logger.log(
              `OrgchartLinkedInSearch: function-grade cache HIT for company="${primaryCompanyName}", functionRoot="${normalizedFunctionRoot}", country="${normalizedCountry}", strategyCap=${maxStrategiesToRun}`,
            );
            await emitProgress('complete', {
              message: `Loaded cached org chart people search with ${cachedFunctionGrade.itemCount} candidates.`,
              itemCount: cachedFunctionGrade.itemCount,
              strategyCount: strategiesToRun.length,
              isCached: true,
            });
            return {
              items: cachedFunctionGrade.items,
              itemCount: cachedFunctionGrade.itemCount,
              isCached: true,
              cacheSource: 'function_grade',
              orgChart: cachedFunctionGrade.orgChart,
              functionGradeCacheMeta: {
                strategyCap: maxStrategiesToRun,
                keywordsHash,
                functionRoot: normalizedFunctionRoot,
                country: normalizedCountry,
              },
              strategyResults: strategiesToRun.map((s) => ({
                strategy: s,
                result: null,
              })),
            };
          }
        }

        if (
          requestId &&
          (await this.orgchartCancelRegistry.isCancelled(requestId))
        ) {
          this.logger.log(
            `Orgchart search aborted by user before execution. requestId=${requestId}`,
          );
          return {
            items: [],
            itemCount: 0,
            strategyResults: strategiesToRun.map((s) => ({
              strategy: s,
              result: null,
            })),
          };
        }

        const unlimited = options?.unlimited === true;
        const unlimitedMaxPerShard =
          getOrgChartUnipileUnlimitedMaxCandidatesPerShard();
        const linkedInExecutionOptions = {
          forceClassicPeopleJson: true as const,
          linkedInAccountId: linkedinSession.accountId,
          linkedInAccountIdSource: linkedinSession.accountIdSource,
          throttlePages: true as const,
          maxCandidates: unlimited
            ? unlimitedMaxPerShard
            : getOrgChartLinkedInMaxCandidates(),
          ...(unlimited
            ? {
                pageDelayMs: randomOrgChartUnipileUnlimitedRequestDelayMs,
                throttleBeforeFirstPage: true as const,
              }
            : {}),
        };

        if (shouldPreResolveOrgchartStrategies && strategiesToRun[0]) {
          try {
            for (const strategyToResolve of strategiesToRun) {
              strategyToResolve.parameters =
                await this.linkedinParameterResolver.resolveParameterIds(
                  strategyToResolve.parameters,
                  linkedinSession.accountId,
                  strategyToResolve.id,
                );
            }
          } catch (error) {
            this.logger.error(
              `Failed to parameterize orgchart LinkedIn search strategies`,
              error as Error,
            );
          }
        }

        let searchPlan:
          | ReturnType<typeof computeOrgChartLinkedInSearchPlan>
          | undefined;
        let unlimitedProgress: OrgchartUnipileUnlimitedProgress | null = null;
        const probeStrategy = strategiesToRun[0];
        if (probeStrategy) {
          try {
            const probe =
              await this.searchExecutionService.probeStrategyFirstPageTotalCount(
                probeStrategy,
                effectiveSearchType,
                searchCategory,
                parameterKey,
                apiToken,
                linkedInExecutionOptions,
              );
            if (probe) {
              searchPlan = computeOrgChartLinkedInSearchPlan({
                totalCountFromApi: probe.totalCount,
                strategiesToRun: strategiesToRun.length,
                searchType: effectiveSearchType,
                country,
                functionRoot,
                linkedinLocationId,
                leadershipOnly: options?.leadershipOnly,
                maxCandidates: unlimited
                  ? unlimitedMaxPerShard
                  : linkedInExecutionOptions.maxCandidates,
              });
              await emitProgress('searchPlan', {
                ...searchPlan,
                unlimited,
                strategyId: probeStrategy.id,
                strategyLabel: probeStrategy.label,
              });
              if (searchPlan.scopeRequired && !unlimited) {
                throw new OrgChartLinkedInScopeRequiredError(
                  `LinkedIn reports ~${searchPlan.estimatedTotalUpperBound.toLocaleString()} matches. Select a country, function, or leadership filter to narrow the search (limit ${searchPlan.threshold}).`,
                  {
                    totalCount: searchPlan.estimatedTotalUpperBound,
                    threshold: searchPlan.threshold,
                    estimatedApiRequests: searchPlan.estimatedApiRequests,
                  },
                );
              }

              if (unlimited && probe.totalCount > unlimitedMaxPerShard) {
                unlimitedProgress = await this.planUnlimitedShardsOrResume({
                  requestId,
                  apiToken,
                  companyName: primaryCompanyName,
                  linkedinCompanyUrl: options?.linkedinCompanyUrl,
                  country,
                  industry: options?.industry,
                  totalCount: probe.totalCount,
                  linkedInAccountId: linkedinSession.accountId,
                  emitProgress,
                });
                if (unlimitedProgress?.compiledShards.length) {
                  strategiesToRun.length = 0;
                  strategiesToRun.push(
                    ...expandStrategiesWithOrgchartUnipileShards({
                      strategies: [probeStrategy],
                      shards: unlimitedProgress.compiledShards,
                      searchType: effectiveSearchType,
                    }),
                  );
                  await emitProgress('unlimitedShardPlan', {
                    message: `Unlimited mode: ${unlimitedProgress.compiledShards.length} shards (${unlimitedProgress.plan.primaryDimension})`,
                    primaryDimension: unlimitedProgress.plan.primaryDimension,
                    shardKeys: unlimitedProgress.compiledShards.map(
                      (shard) => shard.key,
                    ),
                    intentSummary: unlimitedProgress.plan.intentSummary,
                  });
                }
              }
            }
          } catch (error) {
            if (error instanceof OrgChartLinkedInScopeRequiredError) {
              throw error;
            }
            this.logger.warn(
              `OrgchartLinkedInSearch: probe first page failed, continuing without pre-flight count: ${
                error instanceof Error ? error.message : String(error)
              }`,
            );
          }
        }

        const maxPagesForSearch =
          searchPlan?.maxPages ??
          computeOrgChartLinkedInMaxPages(
            undefined,
            linkedInExecutionOptions.maxCandidates,
            effectiveSearchType,
          );

        const validateAndScoreLinkedInResults =
          options?.validateAndScoreLinkedInResults === true;
        const completedStrategyIds = new Set(
          unlimitedProgress?.completedStrategyIds ?? [],
        );
        const unlimitedShardsTotal =
          unlimitedProgress?.compiledShards.length ??
          (unlimited ? strategiesToRun.length : 0);
        const unlimitedEstimatedTotal =
          searchPlan?.estimatedTotalUpperBound ??
          searchPlan?.estimatedTotal ??
          undefined;

        const emitUnlimitedShardProgress = async (input: {
          phase: 'started' | 'completed';
          strategyId: string;
          currentShardKey: string;
        }) => {
          if (!unlimited || unlimitedShardsTotal <= 0) {
            return;
          }

          const profilesCollectedSoFar = strategyResults.reduce(
            (sum, row) =>
              sum + (row.result?.transformedCandidates?.length ?? 0),
            0,
          );
          const shardsCompleted = completedStrategyIds.size;
          const remainingProfiles =
            typeof unlimitedEstimatedTotal === 'number'
              ? Math.max(0, unlimitedEstimatedTotal - profilesCollectedSoFar)
              : undefined;

          if (requestId && unlimitedProgress) {
            unlimitedProgress = {
              ...unlimitedProgress,
              phase: input.phase,
              currentShardKey: input.currentShardKey,
              currentStrategyId:
                input.phase === 'started' ? input.strategyId : undefined,
              profilesCollectedSoFar,
              estimatedTotal: unlimitedEstimatedTotal,
              completedStrategyIds: [...completedStrategyIds],
              updatedAt: new Date().toISOString(),
            };
            await this.orgChartIncrementalBuildCache.setUnlimitedUnipile(
              requestId,
              unlimitedProgress,
            );
          }

          await emitProgress('unlimitedShardProgress', {
            message:
              input.phase === 'started'
                ? `Fetching shard ${shardsCompleted + 1}/${unlimitedShardsTotal} (${input.currentShardKey})…`
                : `Finished shard ${shardsCompleted}/${unlimitedShardsTotal} (${input.currentShardKey}). ~${profilesCollectedSoFar.toLocaleString()} profiles so far${
                    remainingProfiles !== undefined
                      ? `, ~${remainingProfiles.toLocaleString()} remaining`
                      : ''
                  }.`,
            phase: input.phase,
            strategyId: input.strategyId,
            currentShardKey: input.currentShardKey,
            shardsCompleted,
            shardsTotal: unlimitedShardsTotal,
            profilesCollectedSoFar,
            estimatedTotal: unlimitedEstimatedTotal,
            remainingProfiles,
            // Reuse pagination fields so existing FE progress UI can map shards
            page: Math.max(
              1,
              shardsCompleted + (input.phase === 'started' ? 1 : 0),
            ),
            totalPages: unlimitedShardsTotal,
            totalCandidates: profilesCollectedSoFar,
            remainingToFetch: remainingProfiles,
          });
        };

        for (const strategy of strategiesToRun) {
          if (completedStrategyIds.has(strategy.id)) {
            this.logger.log(
              `OrgchartLinkedInSearch unlimited: skipping completed strategy ${strategy.id}`,
            );
            continue;
          }

          if (
            unlimited &&
            strategyResults.reduce(
              (sum, row) =>
                sum + (row.result?.transformedCandidates?.length ?? 0),
              0,
            ) >= ORGCHART_UNIPILE_UNLIMITED_OVERALL_MAX_CANDIDATES
          ) {
            this.logger.log(
              `OrgchartLinkedInSearch unlimited: reached overall max ${ORGCHART_UNIPILE_UNLIMITED_OVERALL_MAX_CANDIDATES}`,
            );
            break;
          }

          const currentShardKey = strategy.id.includes('__')
            ? strategy.id.slice(strategy.id.lastIndexOf('__') + 2)
            : strategy.id;

          if (requestId && unlimitedProgress) {
            unlimitedProgress = {
              ...unlimitedProgress,
              currentStrategyId: strategy.id,
              updatedAt: new Date().toISOString(),
            };
            await this.orgChartIncrementalBuildCache.setUnlimitedUnipile(
              requestId,
              unlimitedProgress,
            );
          }

          await emitUnlimitedShardProgress({
            phase: 'started',
            strategyId: strategy.id,
            currentShardKey,
          });

          const preview = validateAndScoreLinkedInResults
            ? await this.searchExecutionService.executeMultiPageStrategySearch(
                parsedJobDescription,
                strategy,
                effectiveSearchType,
                searchCategory,
                parameterKey,
                apiToken,
                requirement,
                emitProgressSync,
                {
                  forceClassicPeopleJson: true,
                  linkedInAccountId: linkedinSession.accountId,
                },
              )
            : await this.searchExecutionService.executeMultiPageSearchWithoutValidation(
                parsedJobDescription,
                strategy,
                effectiveSearchType,
                searchCategory,
                parameterKey,
                apiToken,
                maxPagesForSearch,
                emitProgressSync,
                linkedInExecutionOptions,
              );
          strategyResults.push({
            strategy,
            result: preview as SearchExecutionResult | null,
          });

          completedStrategyIds.add(strategy.id);

          if (requestId && unlimitedProgress) {
            unlimitedProgress = {
              ...unlimitedProgress,
              completedStrategyIds: [...completedStrategyIds],
              currentStrategyId: undefined,
              currentCursor: undefined,
              updatedAt: new Date().toISOString(),
            };
            await this.orgChartIncrementalBuildCache.setUnlimitedUnipile(
              requestId,
              unlimitedProgress,
            );
          }

          await emitUnlimitedShardProgress({
            phase: 'completed',
            strategyId: strategy.id,
            currentShardKey,
          });

          // Persist raw Unipile pages even if transform/filter later drops everyone.
          await this.persistUnipileRawSearchFromStrategyResults({
            strategyResults,
            searchType: effectiveSearchType,
            companyId: primaryCompanyId,
            companyName: primaryCompanyName,
            mode,
            functionRoot,
            country: normalizedCountry,
            requestId,
          });
        }

        if (requestId && unlimited && unlimitedProgress) {
          await this.orgChartIncrementalBuildCache.clearUnlimitedUnipile(
            requestId,
          );
        }

        const allCandidates = this.dedupeOrgchartCandidates(
          strategyResults.flatMap(
            (strategyResult) =>
              strategyResult.result?.transformedCandidates || [],
          ),
        );

        let candidatesOut = hasSubsetScopeFilters
          ? filterOrgChartCandidatesByCountryAndFunctionRoot(
              allCandidates,
              country,
              functionRoot,
            )
          : businessDivisionRaw && primaryCompanyName
            ? filterOrgChartCandidatesByCountryAndFunctionRoot(
                allCandidates,
                country,
                functionRoot,
              )
            : allCandidates;

        candidatesOut = filterOrgChartCandidatesByNodeStdLabels(
          candidatesOut,
          mode,
          {
            stdFunction: options?.stdFunction,
            stdGrade: options?.stdGrade,
            selectedNodeStdScopes: options?.selectedNodeStdScopes,
          },
        );

        this.logger.log(
          `OrgchartLinkedInSearch: collected ${candidatesOut.length} transformed candidates from ${strategyResults.length} strategy/strategies.`,
        );

        await emitProgress('complete', {
          message: `Completed org chart people search with ${candidatesOut.length} candidates.`,
          itemCount: candidatesOut.length,
          strategyCount: strategyResults.length,
        });

        if (
          isFunctionGradeMode &&
          primaryCompanyName &&
          normalizedFunctionRoot &&
          candidatesOut.length > 0
        ) {
          await this.orgChartCacheService.setCachedFunctionGradeSearch({
            companyName: primaryCompanyName,
            companyId: primaryCompanyId,
            functionRoot: normalizedFunctionRoot,
            country: normalizedCountry,
            searchType: effectiveSearchType,
            strategyCap: maxStrategiesToRun,
            keywordsHash,
            items: candidatesOut,
            itemCount: candidatesOut.length,
          });
        }

        return {
          items: candidatesOut,
          itemCount: candidatesOut.length,
          isCached: false,
          cacheSource: 'none',
          functionGradeCacheMeta:
            isFunctionGradeMode && normalizedFunctionRoot
              ? {
                  strategyCap: maxStrategiesToRun,
                  keywordsHash,
                  functionRoot: normalizedFunctionRoot,
                  country: normalizedCountry,
                }
              : undefined,
          ...(businessDivisionEffective
            ? {
                effectiveCountry: businessDivisionEffective.effectiveCountry,
                effectiveFunctionRoot:
                  businessDivisionEffective.effectiveFunctionRoot,
              }
            : {}),
          strategyResults,
        };
      },
    );
  }

  private dedupeOrgchartCandidates(candidates: unknown[]): unknown[] {
    const seen = new Set<string>();
    const deduped: unknown[] = [];

    for (const candidate of candidates) {
      const row = candidate as Record<string, unknown>;
      const key =
        extractLinkedinProfileUrlFromOrgChartCandidateRow(row)?.toLowerCase() ||
        String(
          row.id ?? row.linkedin_url ?? row.public_identifier ?? '',
        ).trim();
      if (!key || seen.has(key)) {
        continue;
      }
      seen.add(key);
      deduped.push(candidate);
    }

    return deduped;
  }

  private async planUnlimitedShardsOrResume(args: {
    requestId?: string;
    apiToken: string;
    companyName: string;
    linkedinCompanyUrl?: string;
    country?: string;
    industry?: string;
    totalCount: number;
    linkedInAccountId: string;
    emitProgress: (
      event: string,
      data: Record<string, unknown>,
    ) => Promise<void>;
  }): Promise<OrgchartUnipileUnlimitedProgress | null> {
    const requestId = args.requestId?.trim();
    if (requestId) {
      const existing =
        await this.orgChartIncrementalBuildCache.getUnlimitedUnipile(requestId);
      if (existing?.compiledShards?.length) {
        this.logger.log(
          `OrgchartLinkedInSearch unlimited: resuming frozen plan requestId=${requestId} shards=${existing.compiledShards.length} completed=${existing.completedStrategyIds.length}`,
        );
        return existing;
      }
    }

    const workspaceId =
      await this.workspaceQueryService.getWorkspaceIdFromToken(args.apiToken);
    if (!workspaceId) {
      this.logger.warn(
        'OrgchartLinkedInSearch unlimited: no workspaceId; skipping shard plan',
      );
      return null;
    }

    await args.emitProgress('status', {
      message: 'Planning unlimited Unipile shards (LLM)…',
    });

    let planned = await this.orgchartUnipileShardPlannerService.planAndCompile({
      workspaceId,
      companyName: args.companyName,
      linkedinCompanyUrl: args.linkedinCompanyUrl,
      country: args.country,
      industry: args.industry,
      totalCount: args.totalCount,
      linkedInAccountId: args.linkedInAccountId,
    });

    const maxPerShard = getOrgChartUnipileUnlimitedMaxCandidatesPerShard();
    const remaining = planned.compiledShards.find(
      (shard) => shard.remaining === true,
    );
    // One secondary plan when remaining may still exceed the per-search ceiling
    if (
      remaining &&
      args.totalCount > maxPerShard * Math.max(2, planned.compiledShards.length)
    ) {
      try {
        const secondary =
          await this.orgchartUnipileShardPlannerService.planAndCompile({
            workspaceId,
            companyName: args.companyName,
            linkedinCompanyUrl: args.linkedinCompanyUrl,
            country: args.country,
            industry: args.industry,
            totalCount: Math.max(
              maxPerShard + 1,
              Math.floor(args.totalCount / planned.compiledShards.length),
            ),
            linkedInAccountId: args.linkedInAccountId,
            parentDimension: planned.plan.primaryDimension,
            parentExcludedLabels: remaining.excludeLabels,
          });
        const includeOnly = planned.compiledShards.filter(
          (shard) => shard.remaining !== true,
        );
        planned = {
          plan: {
            ...planned.plan,
            rationale: `${planned.plan.rationale} Secondary: ${secondary.plan.rationale}`,
            shards: [
              ...planned.plan.shards.filter(
                (shard) => shard.remaining !== true,
              ),
              ...secondary.plan.shards,
            ],
          },
          compiledShards: [...includeOnly, ...secondary.compiledShards],
          droppedLabels: [...planned.droppedLabels, ...secondary.droppedLabels],
        };
      } catch (error) {
        this.logger.warn(
          `OrgchartLinkedInSearch unlimited: secondary remaining plan failed: ${
            error instanceof Error ? error.message : String(error)
          }`,
        );
      }
    }

    const progress: OrgchartUnipileUnlimitedProgress = {
      plan: planned.plan,
      compiledShards: planned.compiledShards,
      completedStrategyIds: [],
      collectedProfileKeys: [],
      profilesCollectedSoFar: 0,
      estimatedTotal: args.totalCount,
      updatedAt: new Date().toISOString(),
    };

    if (requestId) {
      await this.orgChartIncrementalBuildCache.setUnlimitedUnipile(
        requestId,
        progress,
        { companyName: args.companyName },
      );
    }

    return progress;
  }

  transformUnipileRawItemsToOrgChartCandidates(
    items: LinkedInSearchResult[],
    searchType: 'classic' | 'sales_navigator' | 'recruiter',
  ): CandidateTableRow[] {
    if (!Array.isArray(items) || items.length === 0) {
      return [];
    }

    const transformer =
      searchType === 'recruiter'
        ? this.linkedinRecruiterPeopleTransformer
        : this.linkedinSearchResultTransformer;

    const transformed = transformer.transformSearchResultsToTableFormat(
      items,
      'linkedin_search_job',
      `${searchType} people search results`,
    );

    return transformer.addMetadataToCandidates(transformed, {
      searchType,
      searchCategory: 'people',
      timestamp: new Date().toISOString(),
      processingTime: 0,
    });
  }

  private extractRawLinkedInItemsFromStrategyResults(
    strategyResults: Array<{
      strategy: PeopleSearchStrategyResult;
      result: SearchExecutionResult | null;
    }>,
  ): LinkedInSearchResult[] {
    const seenKeys = new Set<string>();
    const items: LinkedInSearchResult[] = [];

    for (const strategyResult of strategyResults) {
      const searchResults = strategyResult.result?.searchResults as
        | { items?: LinkedInSearchResult[] }
        | null
        | undefined;
      const pageItems = Array.isArray(searchResults?.items)
        ? searchResults.items
        : [];

      for (const item of pageItems) {
        const key =
          (item as { public_identifier?: string }).public_identifier ??
          item.id ??
          (item as { name?: string }).name ??
          '';
        if (!key || seenKeys.has(key)) {
          continue;
        }
        seenKeys.add(key);
        items.push(item);
      }
    }

    return items;
  }

  private async persistUnipileRawSearchFromStrategyResults(input: {
    strategyResults: Array<{
      strategy: PeopleSearchStrategyResult;
      result: SearchExecutionResult | null;
    }>;
    searchType: 'classic' | 'sales_navigator' | 'recruiter';
    companyId?: string;
    companyName?: string;
    mode?: string;
    functionRoot?: string;
    country?: string;
    requestId?: string;
  }): Promise<void> {
    const persistKey = this.orgChartS3Service.persistedCompanyFolderKey(
      input.companyId,
      input.companyName || input.companyId || '',
    );
    if (!persistKey.trim()) {
      return;
    }

    const items = this.extractRawLinkedInItemsFromStrategyResults(
      input.strategyResults,
    );
    if (items.length === 0) {
      return;
    }

    const payload: OrgChartUnipileRawSearchPayload = {
      version: 1,
      savedAt: new Date().toISOString(),
      companyId: input.companyId || undefined,
      companyName: input.companyName || undefined,
      searchType: input.searchType,
      mode: input.mode,
      functionRoot: input.functionRoot,
      country: input.country,
      requestId: input.requestId,
      itemCount: items.length,
      items,
    };

    await this.orgChartS3Service.saveUnipileRawSearch(persistKey, payload);
  }

  async estimateLinkedInOrgChartSearch(
    rawQuery: string,
    cleanedQuery: string,
    searchType: 'classic' | 'sales_navigator' | 'recruiter',
    apiToken: string,
    options?: {
      mode?: string;
      companyName?: string;
      companyNames?: string[];
      companyId?: string;
      jobTitles?: string[];
      country?: string;
      functionRoot?: string;
      stdFunction?: string;
      stdGrade?: string;
      selectedNodeStdScopes?: Array<{
        stdFunction?: string;
        stdGrade?: string;
      }>;
      businessDivisionRawQuery?: string;
      queryGenerator?: 'python' | 'multi_agent';
      linkedinUnipileAccountId?: string;
      linkedinLocationId?: string;
      linkedinLocationName?: string;
      linkedinCompanyParameterId?: string;
      /** Multiple LinkedIn company facet ids (super-impose multi-company). Takes precedence over singular id. */
      linkedinCompanyParameterIds?: string[];
      /** Pre-computed boolean keyword clause (e.g. super-impose mergedKeywords). */
      linkedinKeywords?: string;
      /** Pre-computed current-title boolean (e.g. super-impose mergedJobTitle → role.include). */
      linkedinJobTitle?: string;
      leadershipOnly?: boolean;
    },
  ): Promise<{
    estimatedTotal: number;
    estimatedTotalUpperBound: number;
    estimatedApiRequests: number;
    threshold: number;
    thresholdExceeded: boolean;
    scopeRequired: boolean;
    strategiesExtracted: number;
    strategiesToRun: number;
  }> {
    const requirement = cleanedQuery || rawQuery;
    const mode = options?.mode;
    const primaryCompanyName = options?.companyName?.trim() || '';
    const companyNames =
      options?.companyNames?.map((name) => name.trim()).filter(Boolean) ?? [];
    const rawCountryFromOptions = options?.country?.trim() || '';
    const rawFunctionFromOptions = options?.functionRoot?.trim() || '';
    let country =
      rawCountryFromOptions.toLowerCase() === 'global'
        ? ''
        : rawCountryFromOptions;
    let functionRoot = rawFunctionFromOptions;
    const linkedinLocationId = options?.linkedinLocationId?.trim() || '';
    const linkedinLocationName = options?.linkedinLocationName?.trim() || '';
    const linkedinCompanyParameterIds = (
      options?.linkedinCompanyParameterIds?.length
        ? options.linkedinCompanyParameterIds
        : options?.linkedinCompanyParameterId
          ? [options.linkedinCompanyParameterId]
          : []
    )
      .map((id) => id.trim())
      .filter(Boolean);
    if (!country && linkedinLocationName) {
      country = linkedinLocationName;
    }
    const businessDivisionRaw = options?.businessDivisionRawQuery?.trim();

    let businessDivisionLinkedinKeywords: string | undefined;
    if (businessDivisionRaw && primaryCompanyName) {
      const bdContext = await this.resolveBusinessDivisionLinkedInContext({
        apiToken,
        businessDivisionRaw,
        primaryCompanyName,
        rawCountryFromOptions,
        rawFunctionFromOptions,
        requirement,
        queryGenerator: options?.queryGenerator,
      });
      country = bdContext.country;
      functionRoot = bdContext.functionRoot;
      businessDivisionLinkedinKeywords =
        bdContext.businessDivisionLinkedinKeywords;
    }

    const hasAdditionalFilters =
      !!country || hasMeaningfulOrgChartFunctionRootFilter(functionRoot);
    const isAllPeopleInCompanyMode =
      searchType === 'classic' &&
      !!primaryCompanyName &&
      mode === 'entire_company' &&
      !hasAdditionalFilters &&
      !businessDivisionRaw;

    return this.linkedinUnipileEstimateAccountService.withEstimateLinkedinSession(
      apiToken,
      options?.linkedinUnipileAccountId,
      async (linkedinSession) => {
        const effectiveSearchType = resolveEffectiveLinkedinSearchType(
          searchType,
          linkedinSession,
          this.environmentService.get('LINKEDIN_UNIPILE_INFER_SEARCH_TYPE'),
        );

        const routerOutcome =
          await this.orgchartLinkedInQueryRouterService.buildOrgchartLinkedInStrategies(
            {
              rawQuery,
              cleanedQuery,
              requirement,
              searchType: effectiveSearchType,
              mode,
              primaryCompanyName,
              companyNames: companyNames.length > 0 ? companyNames : undefined,
              jobTitles: options?.jobTitles,
              country,
              functionRoot,
              stdFunction: options?.stdFunction,
              stdGrade: options?.stdGrade,
              selectedNodeStdScopes: options?.selectedNodeStdScopes,
              businessDivisionLinkedinKeywords,
              isAllPeopleInCompanyMode,
              apiToken,
              queryGenerator: options?.queryGenerator,
              linkedinCompanyIds:
                linkedinCompanyParameterIds.length > 0
                  ? linkedinCompanyParameterIds
                  : undefined,
              linkedinLocationIds: linkedinLocationId
                ? [linkedinLocationId]
                : undefined,
              linkedinCompanyDisplay:
                linkedinCompanyParameterIds.length > 0
                  ? linkedinCompanyParameterIds.map((id, index) => ({
                      id,
                      title: companyNames[index] || primaryCompanyName || id,
                    }))
                  : undefined,
              linkedinLocationDisplay: linkedinLocationId
                ? [
                    {
                      id: linkedinLocationId,
                      title: linkedinLocationName || linkedinLocationId,
                    },
                  ]
                : undefined,
              linkedinKeywords: options?.linkedinKeywords,
              linkedinJobTitle: options?.linkedinJobTitle,
            },
          );

        const strategies = routerOutcome.strategies;
        const searchCategory: 'people' = 'people';
        const parameterKey = constructSearchParamKey(
          effectiveSearchType,
          searchCategory,
        );
        const configuredMaxStrategiesRaw = process.env.ORGCHART_MAX_STRATEGIES;
        const configuredMaxStrategiesParsed =
          configuredMaxStrategiesRaw !== undefined
            ? Number.parseInt(configuredMaxStrategiesRaw, 10)
            : NaN;
        const maxStrategiesToRun =
          Number.isFinite(configuredMaxStrategiesParsed) &&
          configuredMaxStrategiesParsed > 0
            ? configuredMaxStrategiesParsed
            : 1;
        const strategiesToRun =
          strategies.length > 0 ? strategies.slice(0, maxStrategiesToRun) : [];
        const linkedInExecutionOptions = {
          forceClassicPeopleJson: true as const,
          linkedInAccountId: linkedinSession.accountId,
          linkedInAccountIdSource: linkedinSession.accountIdSource,
        };
        const maxCandidates = getOrgChartLinkedInMaxCandidates();

        if (!strategiesToRun[0]) {
          return {
            estimatedTotal: 0,
            estimatedTotalUpperBound: 0,
            estimatedApiRequests: 0,
            threshold: maxCandidates,
            thresholdExceeded: false,
            scopeRequired: false,
            strategiesExtracted: strategies.length,
            strategiesToRun: 0,
          };
        }

        try {
          for (const strategyToResolve of strategiesToRun) {
            strategyToResolve.parameters =
              await this.linkedinParameterResolver.resolveParameterIds(
                strategyToResolve.parameters,
                linkedinSession.accountId,
                strategyToResolve.id,
              );
          }
        } catch (error) {
          this.logger.warn(
            `estimateLinkedInOrgChartSearch: parameter resolution failed: ${
              error instanceof Error ? error.message : String(error)
            }`,
          );
        }

        const probe =
          await this.searchExecutionService.probeStrategyFirstPageTotalCount(
            strategiesToRun[0],
            effectiveSearchType,
            searchCategory,
            parameterKey,
            apiToken,
            linkedInExecutionOptions,
          );
        const totalCount = probe?.totalCount ?? 0;
        const plan = computeOrgChartLinkedInSearchPlan({
          totalCountFromApi: totalCount,
          strategiesToRun: strategiesToRun.length,
          searchType: effectiveSearchType,
          country,
          functionRoot,
          linkedinLocationId,
          leadershipOnly: options?.leadershipOnly,
          maxCandidates,
        });

        return {
          estimatedTotal: plan.estimatedTotal,
          estimatedTotalUpperBound: plan.estimatedTotalUpperBound,
          estimatedApiRequests: plan.estimatedApiRequests,
          threshold: plan.threshold,
          thresholdExceeded: plan.thresholdExceeded,
          scopeRequired: plan.scopeRequired,
          strategiesExtracted: strategies.length,
          strategiesToRun: strategiesToRun.length,
        };
      },
    );
  }

  async buildOrgChartFromLinkedInCompanyCandidates(
    candidates: OrgChartCandidateInput[],
    options: {
      companyName: string;
      companyId?: string;
      mode?: string;
      function?: string;
      /** When set, used as job_company_linkedin_url for the Python service (overrides /company/{companyId}) */
      companyLinkedinUrl?: string;
      /** Company website from the build request; persisted on orgchart.json top-level metadata. */
      website?: string;
      /** Raw industry label forwarded to Python list_data.industry */
      industry?: string;
      /** Macro category override forwarded to Python list_data.industry_category */
      industryCategory?: string;
      /**
       * When a candidate row has no `source`, map profile provenance using this
       * chart-level channel (server-only; clients receive opaque `ds_*` slugs on nodes).
       */
      profileSourceFallback?: OrgChartLinkedinCandidateSource;
      /** Optional MonthYear snapshot filter in YYYY-MM. */
      asOfMonth?: string;
    },
  ): Promise<OrgChartData> {
    const { companyName, companyId, mode, function: fn } = options;
    const normalizedCompanyName = (companyName ?? '').trim();
    const normalizedCompanyId =
      (companyId ?? '').trim() ||
      (normalizedCompanyName
        ? normalizedCompanyName.replace(/\s+/g, '').toLowerCase()
        : '');

    const trimmedCanonical = options.companyLinkedinUrl?.trim();
    const companyLinkedinUrl =
      trimmedCanonical && trimmedCanonical.length > 0
        ? trimmedCanonical.replace(/\/+$/, '')
        : normalizedCompanyId !== ''
          ? `https://www.linkedin.com/company/${normalizedCompanyId}`
          : '';
    const normalizedWebsite = options.website?.trim() ?? '';

    const applyBuildRequestCompanyMetadata = <T extends OrgChartData>(
      orgChart: T,
    ): T =>
      applyOrgChartCompanyMetadata(orgChart, {
        website: normalizedWebsite || undefined,
        linkedinCompanyUrl: companyLinkedinUrl || undefined,
      }) as T;

    const urlToSlug = new Map<string, string>();
    const urlToContact = new Map<string, OrgChartNodeContactAvailability>();
    /** When `linkedin_url` is empty, merge hints onto nodes by `candidates[i].id`. */
    const personIdToContact = new Map<
      string,
      OrgChartNodeContactAvailability
    >();
    const { profileSourceFallback } = options;

    const asOfMonthTrimmed = options.asOfMonth?.trim() ?? '';
    const modeNorm = (mode ?? '').trim().toLowerCase();
    const isEntireCompany = modeNorm === 'entire_company';

    let candidatesForSnapshot = candidates as Array<Record<string, unknown>>;
    if (asOfMonthTrimmed) {
      candidatesForSnapshot = applyAsOfSnapshotToCandidates({
        candidates: candidatesForSnapshot,
        companyName: normalizedCompanyName,
        companyLinkedinUrl: companyLinkedinUrl || undefined,
        asOfMonth: asOfMonthTrimmed,
      });
    } else if (isEntireCompany) {
      candidatesForSnapshot = applyEntireCompanyExperienceTitlesToCandidates({
        candidates: candidatesForSnapshot,
        companyName: normalizedCompanyName,
        companyLinkedinUrl: companyLinkedinUrl || undefined,
      });
    }

    const tenureByUrl = new Map<string, 'current' | 'past'>();
    const tenureById = new Map<string, 'current' | 'past'>();
    const unipileByUrl = new Map<string, OrgChartUnipileProfileFields>();
    const unipileById = new Map<string, OrgChartUnipileProfileFields>();
    for (const candidate of candidatesForSnapshot) {
      const raw = candidate as Record<string, unknown>;
      const tenure = companyTenureFromDerivedExperience({
        row: raw,
        companyName: normalizedCompanyName,
        companyLinkedinUrl: companyLinkedinUrl || undefined,
      });
      const li = extractLinkedinProfileUrlFromOrgChartCandidateRow(raw).trim();
      const rawPeopleId =
        typeof raw.peopleId === 'string' ? raw.peopleId.trim() : '';
      const rawTempId = typeof raw.tempId === 'string' ? raw.tempId.trim() : '';
      const rawRowId = typeof raw.id === 'string' ? raw.id.trim() : '';
      const idForLookup =
        rawPeopleId.length > 0
          ? rawPeopleId
          : rawTempId.length > 0
            ? rawTempId
            : rawRowId.length > 0
              ? rawRowId
              : '';

      if (tenure !== 'unknown') {
        if (li.length > 0) {
          tenureByUrl.set(normalizeOrgChartLinkedinUrlKey(li), tenure);
        }
        if (idForLookup.length > 0) {
          tenureById.set(idForLookup, tenure);
        }
      }

      const unipileFields = extractUnipileProfileFieldsFromSearchRow(raw);
      if (Object.keys(unipileFields).length > 0) {
        if (li.length > 0) {
          unipileByUrl.set(normalizeOrgChartLinkedinUrlKey(li), unipileFields);
        }
        if (idForLookup.length > 0) {
          unipileById.set(idForLookup, unipileFields);
        }
      }
    }

    const people: StandardizedOrgChartPerson[] = candidatesForSnapshot.map(
      (candidate, index) => {
        const raw = candidate as Record<string, unknown>;

        const fullName =
          (typeof (raw as { fullName?: unknown }).fullName === 'string' &&
            (raw as { fullName: string }).fullName) ||
          (typeof (raw as { name?: unknown }).name === 'string' &&
            (raw as { name: string }).name) ||
          '';

        const rawJob =
          typeof (raw as { jobTitle?: unknown }).jobTitle === 'string'
            ? (raw as { jobTitle: string }).jobTitle?.trim()
            : '';
        const rawHeadline =
          typeof (raw as { headline?: unknown }).headline === 'string'
            ? (raw as { headline: string }).headline?.trim()
            : '';
        const rawJobTitleSnake =
          typeof (raw as { job_title?: unknown }).job_title === 'string'
            ? (raw as { job_title: string }).job_title?.trim()
            : '';
        const rawLinkedInHeadline =
          typeof (raw as { linkedin_headline?: unknown }).linkedin_headline ===
          'string'
            ? (raw as { linkedin_headline: string }).linkedin_headline?.trim()
            : '';
        const jobTitleStr =
          (rawJob && rawJob !== 'N/A' ? rawJob : '') ||
          rawHeadline ||
          rawJobTitleSnake ||
          rawLinkedInHeadline ||
          '';
        const jobTitle = typeof jobTitleStr === 'string' ? jobTitleStr : '';

        const jobCompanyName =
          (typeof (raw as { jobCompanyName?: unknown }).jobCompanyName ===
            'string' &&
            (raw as { jobCompanyName: string }).jobCompanyName) ||
          (typeof (raw as { company?: unknown }).company === 'string' &&
            (raw as { company: string }).company) ||
          normalizedCompanyName;

        const locationName =
          (typeof (raw as { locationName?: unknown }).locationName ===
            'string' &&
            (raw as { locationName: string }).locationName) ||
          (typeof (raw as { location?: unknown }).location === 'string' &&
            (raw as { location: string }).location) ||
          '';

        const industry =
          (typeof (raw as { industry?: unknown }).industry === 'string' &&
            (raw as { industry: string }).industry) ||
          '';

        const linkedinUrl =
          extractLinkedinProfileUrlFromOrgChartCandidateRow(raw);

        const locationCountry =
          (typeof (raw as { locationCountry?: unknown }).locationCountry ===
            'string' &&
            (raw as { locationCountry: string }).locationCountry) ||
          '';

        const locationRegion =
          (typeof (raw as { locationRegion?: unknown }).locationRegion ===
            'string' &&
            (raw as { locationRegion: string }).locationRegion) ||
          '';

        const locationLocality =
          (typeof (raw as { locationLocality?: unknown }).locationLocality ===
            'string' &&
            (raw as { locationLocality: string }).locationLocality) ||
          '';

        const rawPeopleId =
          typeof (raw as { peopleId?: unknown }).peopleId === 'string'
            ? (raw as { peopleId: string }).peopleId.trim()
            : '';
        const rawTempId =
          typeof (raw as { tempId?: unknown }).tempId === 'string'
            ? (raw as { tempId: string }).tempId.trim()
            : '';
        const rawRowId =
          typeof (raw as { id?: unknown }).id === 'string'
            ? (raw as { id: string }).id.trim()
            : '';
        const idValue =
          (rawPeopleId.length > 0 ? rawPeopleId : '') ||
          (rawTempId.length > 0 ? rawTempId : '') ||
          (rawRowId.length > 0 ? rawRowId : '') ||
          (linkedinUrl !== '' ? linkedinUrl : '') ||
          `${fullName || 'candidate'}-${jobCompanyName || 'company'}-${index}`;

        const profilePictureUrl =
          (typeof (raw as { profile_picture_url?: unknown })
            .profile_picture_url === 'string' &&
            (raw as { profile_picture_url: string }).profile_picture_url) ||
          (typeof (raw as { profile_picture_url_large?: unknown })
            .profile_picture_url_large === 'string' &&
            (raw as { profile_picture_url_large: string })
              .profile_picture_url_large) ||
          (typeof (raw as { profilePictureUrl?: unknown }).profilePictureUrl ===
            'string' &&
            (raw as { profilePictureUrl: string }).profilePictureUrl) ||
          (typeof (raw as { displayPicture?: unknown }).displayPicture ===
            'string' &&
            (raw as { displayPicture: string }).displayPicture) ||
          '';

        const publicSlug =
          this.orgChartProfileDataSourceMapperService.toPublicSlugFromRow(
            raw,
            profileSourceFallback,
          );
        if (publicSlug && linkedinUrl.trim().length > 0) {
          urlToSlug.set(
            normalizeOrgChartLinkedinUrlKey(linkedinUrl),
            publicSlug,
          );
        }

        const contactSlot = readProviderContactHintsFromSearchRow(
          raw,
          ORGCHART_DATA_SOURCE_SLUG_APOLLO,
        );
        if (
          linkedinUrl.trim().length > 0 &&
          (contactSlot.hasEmail !== undefined ||
            contactSlot.hasDirectPhone !== undefined ||
            contactSlot.hasOrgPhone !== undefined)
        ) {
          urlToContact.set(
            normalizeOrgChartLinkedinUrlKey(linkedinUrl),
            contactSlot,
          );
        }
        if (
          idValue.trim().length > 0 &&
          (contactSlot.hasEmail !== undefined ||
            contactSlot.hasDirectPhone !== undefined ||
            contactSlot.hasOrgPhone !== undefined)
        ) {
          personIdToContact.set(idValue.trim(), contactSlot);
        }

        return {
          full_name: fullName,
          job_title: jobTitle,
          job_company_linkedin_url: companyLinkedinUrl,
          job_company_id: normalizedCompanyId || jobCompanyName || '',
          job_company_name: jobCompanyName,
          industry,
          country: locationCountry || 'global',
          job_company_website: normalizedWebsite,
          linkedin_url: linkedinUrl,
          facebook_url: '',
          twitter_url: '',
          gender: '',
          location_country: locationCountry,
          location_region: locationRegion,
          location_locality: locationLocality,
          location_metro: '',
          location_name: locationName,
          inferred_salary: '',
          inferred_years_experience: '',
          emails: '',
          phone_numbers: '',
          profile_picture_url: profilePictureUrl,
          id: idValue,
          ...extractUnipileProfileFieldsFromSearchRow(raw),
        };
      },
    );

    const peopleWithAvatars =
      await this.candidateAvatarStorageService.ingestBatch(people);

    this.logger.log(
      `OrgchartLinkedInSearch: building org chart from ${peopleWithAvatars.length} candidates for company="${normalizedCompanyName}"`,
    );

    const jobNameSuffix = fn
      ? fn.replace(/\s+/g, '-').toLowerCase()
      : mode === 'leadership'
        ? 'leadership'
        : mode === 'entire_company'
          ? 'entire'
          : (mode ?? 'chart');
    const jobName = `orgchart-${normalizedCompanyName.replace(/\s+/g, '-')}-${jobNameSuffix}`;

    const yugaNormalizedId = normalizedCompanyId
      .replace(/-/g, '_')
      .toLowerCase();
    const isYugaLabsCompany =
      yugaNormalizedId === 'yuga_labs' ||
      normalizedCompanyName.toLowerCase().trim() === 'yuga labs';

    try {
      const built =
        await this.pythonOrgChartService.createOrgChartFromStandardizedPeople({
          people: peopleWithAvatars,
          jobName,
          projectId: normalizedCompanyId || undefined,
          functionRoot: fn,
          industry: options.industry,
          industryCategory: options.industryCategory,
        });
      const apolloPublicSlug =
        this.orgChartProfileDataSourceMapperService.toPublicSlugFromRow({
          source: 'apollo',
        });
      const isApolloChart =
        options.profileSourceFallback === 'm7kq' ||
        options.profileSourceFallback === 'apollo';
      const withDataSourceSlugs =
        isApolloChart && apolloPublicSlug !== undefined
          ? assignApolloPublicSlugToAllPersonSlots(built, apolloPublicSlug)
          : apolloPublicSlug !== undefined
            ? backfillUnmappedLinkedInSlotsWithApolloSlug(
                mergeProfileSourceSlugsOntoOrgChartData(built, urlToSlug),
                apolloPublicSlug,
              )
            : mergeProfileSourceSlugsOntoOrgChartData(built, urlToSlug);
      const withUrlContact = mergeContactAvailabilityOntoOrgChartData(
        withDataSourceSlugs,
        urlToContact,
      );
      const merged = mergeContactAvailabilityOntoOrgChartDataByPersonId(
        withUrlContact,
        personIdToContact,
      );
      const withTenure = mergeOrgChartCompanyTenureOntoOrgChartData(
        merged,
        tenureByUrl,
        tenureById,
      );
      const withUnipile = mergeOrgChartUnipileProfileFieldsOntoOrgChartData(
        withTenure,
        unipileByUrl,
        unipileById,
      );
      const withMetadata = applyBuildRequestCompanyMetadata(
        apolloPublicSlug
          ? applyApolloOnlyNodeLockState(withUnipile, apolloPublicSlug)
          : withUnipile,
      );

      return withMetadata;
    } catch (error) {
      if (!isYugaLabsCompany) {
        throw error;
      }
      const staticChart =
        await this.pythonOrgChartService.loadYugaLabsStaticAssistOrNull();
      if (!staticChart) {
        throw error;
      }
      this.logger.warn(
        `Yuga Labs org chart build failed; using static yuga_labs_all_org_chart_assist.json. ${error instanceof Error ? error.message : String(error)}`,
      );
      const apolloPublicSlug =
        this.orgChartProfileDataSourceMapperService.toPublicSlugFromRow({
          source: 'apollo',
        });
      const isApolloChart =
        options.profileSourceFallback === 'm7kq' ||
        options.profileSourceFallback === 'apollo';
      const withDataSourceSlugs =
        isApolloChart && apolloPublicSlug !== undefined
          ? assignApolloPublicSlugToAllPersonSlots(
              staticChart,
              apolloPublicSlug,
            )
          : apolloPublicSlug !== undefined
            ? backfillUnmappedLinkedInSlotsWithApolloSlug(
                mergeProfileSourceSlugsOntoOrgChartData(staticChart, urlToSlug),
                apolloPublicSlug,
              )
            : mergeProfileSourceSlugsOntoOrgChartData(staticChart, urlToSlug);
      const withUrlContact = mergeContactAvailabilityOntoOrgChartData(
        withDataSourceSlugs,
        urlToContact,
      );
      const merged = mergeContactAvailabilityOntoOrgChartDataByPersonId(
        withUrlContact,
        personIdToContact,
      );
      const withTenure = mergeOrgChartCompanyTenureOntoOrgChartData(
        merged,
        tenureByUrl,
        tenureById,
      );
      const withUnipile = mergeOrgChartUnipileProfileFieldsOntoOrgChartData(
        withTenure,
        unipileByUrl,
        unipileById,
      );
      return applyBuildRequestCompanyMetadata(
        apolloPublicSlug
          ? applyApolloOnlyNodeLockState(withUnipile, apolloPublicSlug)
          : withUnipile,
      );
    }
  }

  /**
   * Shared business-division path: Nest intent LLM → merge UI defaults → title-taxonomy
   * enrichment (function_root / role) AND'd onto division keywords. Used by full build
   * and estimate probe so both hit LinkedIn with the same combined query.
   */
  private async resolveBusinessDivisionLinkedInContext(args: {
    apiToken: string;
    businessDivisionRaw: string;
    primaryCompanyName: string;
    rawCountryFromOptions: string;
    rawFunctionFromOptions: string;
    requirement: string;
    queryGenerator?: OrgchartQueryGeneratorPreference;
    sendEvent?: (event: string, data: unknown) => void | boolean;
    onBeforeParse?: () => void | Promise<void>;
    enrichSendEvent?: (
      event: string,
      data: Record<string, unknown>,
    ) => boolean | void;
  }): Promise<{
    country: string;
    functionRoot: string;
    businessDivisionLinkedinKeywords: string;
    businessDivisionEffective: {
      effectiveCountry?: string;
      effectiveFunctionRoot?: string;
    };
  }> {
    await args.onBeforeParse?.();

    const workspaceId =
      await this.workspaceQueryService.getWorkspaceIdFromToken(args.apiToken);
    const { openAIclient: openaiClient } =
      await this.workspaceQueryService.initializeLLMClients(workspaceId);

    const parsed = await this.orgChartIntentService.resolveBusinessDivision(
      openaiClient,
      {
        companyName: args.primaryCompanyName,
        userRawText: args.businessDivisionRaw,
        defaultCountry: args.rawCountryFromOptions,
        defaultFunctionRoot: args.rawFunctionFromOptions,
      },
      args.sendEvent,
    );

    const merged = mergeFilters(
      parsed,
      args.rawCountryFromOptions,
      args.rawFunctionFromOptions,
    );

    if (!merged.businessDivisionKeywords) {
      throw new Error(
        'Business division intent did not produce business_division_keywords',
      );
    }

    const country =
      merged.effectiveCountryRaw === '' ||
      merged.effectiveCountryRaw.toLowerCase() === 'global'
        ? ''
        : merged.effectiveCountryRaw;
    const functionRoot = merged.effectiveFunctionRoot;

    const titleTaxonomyResolvedIntent = buildTitleTaxonomyResolvedIntent({
      companyName: args.primaryCompanyName,
      parsed,
      effectiveFunctionRoot: merged.effectiveFunctionRoot,
    });

    const businessDivisionLinkedinKeywords =
      await this.orgchartLinkedInQueryRouterService.enrichBusinessDivisionLinkedinKeywords(
        {
          workspaceId,
          queryGenerator: args.queryGenerator,
          businessDivisionRaw: args.businessDivisionRaw,
          primaryCompanyName: args.primaryCompanyName,
          baseBusinessDivisionKeywords: merged.businessDivisionKeywords,
          requirementForMultiAgent: args.requirement,
          titleTaxonomyResolvedIntent,
          sendEvent: args.enrichSendEvent,
        },
      );

    this.logger.log(
      `Business division LinkedIn keywords for "${args.primaryCompanyName}": ${businessDivisionLinkedinKeywords}`,
    );

    return {
      country,
      functionRoot,
      businessDivisionLinkedinKeywords,
      businessDivisionEffective: {
        effectiveCountry: country === '' ? 'global' : country,
        effectiveFunctionRoot: functionRoot || undefined,
      },
    };
  }

  private buildFunctionGradeKeywordsHash(
    strategies: Array<{
      id?: string;
      label?: string;
      parameters?: Record<string, unknown>;
    }>,
  ): string {
    const normalized = strategies.map((strategy) => {
      const rawKeywords = strategy.parameters?.keywords;
      const rawJobTitle = strategy.parameters?.job_title;
      const keywords =
        typeof rawKeywords === 'string' ? rawKeywords.trim().toLowerCase() : '';
      const jobTitle =
        typeof rawJobTitle === 'string' ? rawJobTitle.trim().toLowerCase() : '';
      return {
        id: strategy.id ?? '',
        label: strategy.label ?? '',
        keywords,
        jobTitle,
      };
    });

    return createHash('sha256')
      .update(JSON.stringify(normalized))
      .digest('hex');
  }

  private logStrategies(strategies: PeopleSearchStrategyResult[]): void {
    this.logger.log(
      `Strategies extracted: ${strategies.length} strategies found`,
    );
    strategies.forEach((strategy) => {
      this.logger.log(
        `[Strategy: ${strategy.id}] Strategy details: ${JSON.stringify({ id: strategy.id, label: strategy.label }, null, 2)}`,
      );
      this.logger.log(
        `[Strategy: ${strategy.id}] Strategy parameters: ${JSON.stringify(strategy.parameters, null, 2)}`,
      );
    });
  }
}
