import {
  Inject,
  Injectable,
  Logger,
  Optional,
  forwardRef,
} from '@nestjs/common';
import {
  parseWorkspaceMemberLinkedinProfile,
  workspaceMemberLinkedinProfileMatchesAccountId,
  type LinkedInSearchType,
} from 'twenty-shared';
import { ApifyLinkedInCompanyProfileTransformerService } from 'src/engine/core-modules/candidate-data-sources/services/data-sources/apify-linkedin-company-profile-transformer.service';
import type { CandidateTableRow } from 'src/engine/core-modules/candidate-data-sources/services/data-sources/linkedin-search-transformer.service';
import {
  ApifyService,
  type ApifyRunLogProgressArgs,
} from '../../apify/services/apify.service';
import { withAcquiredAccountRateLimit } from 'src/engine/core-modules/account-rate-limit/acquire-account-rate-limit.util';
import { LinkedinUnipileRequestService } from 'src/engine/core-modules/arx-chat/services/linkedin-unipile-request.service';
import {
  isLinkedInSearchCursorRequest,
  shouldCountLinkedInSearchQuota,
  type LinkedInSearchQuotaInput,
} from 'src/engine/core-modules/linkedin-search/utils/linkedin-search-quota.util';
import { WorkspaceQueryService } from '../../workspace-modifications/workspace-modifications.service';
import { LinkedInSearchParameterType } from '../types/linkedin-search-parameter.type';
import {
  LinkedInClassicCompaniesSearchRequest,
  LinkedInClassicJobsSearchRequest,
  LinkedInClassicPeopleSearchRequest,
  LinkedInClassicPostsSearchRequest,
  LinkedInRecruiterPeopleSearchRequest,
  LinkedInSalesNavigatorCompaniesSearchRequest,
  LinkedInSalesNavigatorPeopleSearchRequest,
  LinkedInSearchFromUrlRequest,
  LinkedInSearchRequest,
  LinkedInSearchWithCursorRequest,
} from '../types/linkedin-search-request.type';
import {
  LinkedInErrorResponse,
  LinkedInSearchParametersList,
  LinkedInSearchResponse,
} from '../types/linkedin-search-response.type';
import {
  normalizeSalesNavigatorCompaniesSearchRequest,
  normalizeSalesNavigatorPeopleSearchRequest,
} from '../utils/normalize-sales-navigator-search-request.util';
import { canonicalizeLinkedInSearchRequest } from '../utils/canonicalize-linkedin-search-request.util';
import {
  SALES_NAVIGATOR_ACCOUNT_LIST_DEFAULT_SORT_BY,
  SALES_NAVIGATOR_ACCOUNT_LIST_DEFAULT_SORT_ORDER,
  toUnipileV2AccountListId,
} from '../utils/sales-navigator-account-list-sort.util';
import { isSalesNavigatorSearchParameterType } from '../utils/sales-navigator-search-parameter-type.util';
import { RawSearchRequestBuilder } from '../utils/raw-search-request-builder.util';
import {
  clampUnipileRelationsLimit,
  normalizeUnipileUserRelationsList,
  type UnipileUserRelationsList,
} from '../utils/unipile-user-relations.util';
import { LinkedInHtmlParserService } from './linkedin-html-parser.service';
import { LinkedInSessionTrackerService } from './linkedin-session-tracker.service';
import { RawFetchArchiveService } from 'src/engine/core-modules/raw-fetch-archive/raw-fetch-archive.service';

import { ProviderQueryCacheService } from 'src/engine/core-modules/cache-storage/services/provider-query-cache.service';
import { UnipileV2AccountResolver } from './unipile-v2-account.resolver';
import {
  formatUnavailableLinkedinSearchModeMessage,
  isLinkedinSearchMode,
  LinkedinSearchModeUnavailableError,
  resolveLinkedinSearchMode,
  type LinkedinSearchCategory,
  type ResolvedLinkedinSearchMode,
} from '../utils/linkedin-search-mode.util';
import { toLinkedinSearchBody } from '../utils/map-linkedin-query-set-to-search-parameters.util';

// v2 keys the search by company identity, so two spellings of one employer
// share one Unipile search instead of paying for both.
const UNIPILE_SEARCH_CACHE_PREFIX = 'unipile-search:v2';

/** Default Apify actor: LinkedIn company profile / employee scraper (console id). Override via APIFY_LINKEDIN_COMPANY_PROFILE_ACTOR_ID. */
export const LINKEDIN_COMPANY_PROFILE_SCRAPER_ACTOR_ID =
  process.env.APIFY_LINKEDIN_COMPANY_PROFILE_ACTOR_ID?.trim() ||
  'Vb6LZkh4EqRlR0Ka9';

export type LinkedInCompanyProfileApifyFetchParams = {
  linkedinCompanyUrl: string;
  maxItems: number;
  profileScraperMode?: string;
  companyBatchMode?: 'all_at_once' | 'one_by_one';
  searchQuery?: string;
  jobTitles?: string[];
  locations?: string[];
  defaultCompanyName: string;
  companyLinkedinUrl?: string;
  onProgress?: (message: string) => void | Promise<void>;
};

export type ApifyEmployeeSearchFetchParams = {
  linkedinCompanyUrl: string;
  /** Max profiles to scrape (bounded). Use 1000 to fetch “all” within guardrails. */
  maxProfiles?: number;
  /** Apify actor supports currentCompanies vs pastCompanies queries. */
  employment: 'current' | 'past';
  profileScraperMode?: string;
  startPage?: number;
  defaultCompanyName: string;
  companyLinkedinUrl?: string;
  actorId?: string;
  onProgress?: (message: string) => void | Promise<void>;
};

/** Parsed from Apify linkedin-company-employees actor log lines (org chart progress). */
export type ApifyLinkedinCompanyScraperLogParseResult =
  | { kind: 'profiles_total'; total: number }
  | { kind: 'search_page'; page: number; profilesOnPage: number };

export function parseApifyLinkedinCompanyScraperLogLine(
  line: string,
): ApifyLinkedinCompanyScraperLogParseResult | null {
  const s = line.trim();
  const totalM = s.match(/Found (\d+) profiles total/i);
  if (totalM) {
    return { kind: 'profiles_total', total: Number(totalM[1]) };
  }
  const pageM = s.match(
    /Scraped search page (\d+)\.\s*Found (\d+) profiles on the page\./i,
  );
  if (pageM) {
    return {
      kind: 'search_page',
      page: Number(pageM[1]),
      profilesOnPage: Number(pageM[2]),
    };
  }
  return null;
}

/** Strips Apify actor log line prefix like `2026-04-06T12:38:57.335Z ` for cleaner UI. */
export function stripApifyLogLineTimestamp(line: string): string {
  return line.replace(/^\d{4}-\d{2}-\d{2}T[\d:.-]+Z\s+/, '').trim();
}

/**
 * Lines we do not forward to org-chart progress (too noisy or not useful).
 * Other log lines (scraping query, pages, ACTOR status, success, etc.) are forwarded.
 */
export function isApifyLogLineNoiseForOrgChartProgress(line: string): boolean {
  const s = line.trim();
  if (/^Scraped profile\s+https?:\/\//i.test(s)) {
    return true;
  }
  if (/System info\s*\{/i.test(s)) {
    return true;
  }
  return false;
}

/** How org-chart / candidate lists are sourced from LinkedIn. */
export type LinkedInCandidateFetchMode = 'unipile' | 'apify';

@Injectable()
export class LinkedInSearchService {
  private readonly logger = new Logger(LinkedInSearchService.name);
  private readonly baseUrl: string;
  private readonly apiKey: string;
  private readonly minRequestIntervalMs: number;
  private lastRequestTimestamp = 0;
  private requestLock: Promise<void> = Promise.resolve();

  constructor(
    private readonly requestTracker: LinkedInSessionTrackerService,
    private readonly workspaceQueryService: WorkspaceQueryService,
    private readonly htmlParser: LinkedInHtmlParserService,
    private readonly apifyService: ApifyService,
    @Inject(forwardRef(() => ApifyLinkedInCompanyProfileTransformerService))
    private readonly apifyLinkedInCompanyProfileTransformer: ApifyLinkedInCompanyProfileTransformerService,
    private readonly unipileV2AccountResolver: UnipileV2AccountResolver,
    private readonly linkedinUnipileRequestService: LinkedinUnipileRequestService,
    private readonly providerQueryCache: ProviderQueryCacheService,
    @Optional()
    private readonly rawFetchArchiveService?: RawFetchArchiveService,
  ) {
    this.baseUrl = process.env.UNIPILE_API_URL || '';
    this.apiKey = process.env.UNIPILE_ACCESS_TOKEN || '';

    if (!this.apiKey) {
      this.logger.warn('LinkedIn Unipile API key not configured');
    }

    // Ensure minimum 1 second delay between requests
    this.minRequestIntervalMs = Math.max(
      1000,
      Number(process.env.LINKEDIN_REQUEST_DELAY_MS ?? 1000),
    );
  }

  // The stored profile of the member who owns this account, if it is still
  // that account's profile. Null when unknown: every mode is then allowed.
  async findStoredLinkedinProfile(
    workspaceId: string | undefined,
    accountId: string,
  ): Promise<unknown> {
    if (!workspaceId) {
      return null;
    }

    try {
      const profiles =
        await this.workspaceQueryService.listWorkspaceMemberLinkedinUnipileProfiles(
          workspaceId,
        );
      const owner = profiles.find(
        (profile) => profile.linkedinUnipileAccountId === accountId,
      );
      const stored = parseWorkspaceMemberLinkedinProfile(
        owner?.linkedinProfile,
      );

      // A profile fetched for an earlier account says nothing about this one
      return workspaceMemberLinkedinProfileMatchesAccountId(stored, accountId)
        ? stored
        : null;
    } catch (error) {
      this.logger.warn(
        `LinkedIn search mode: stored profile lookup failed for account ${accountId}: ${
          error instanceof Error ? error.message : String(error)
        }`,
      );

      return null;
    }
  }

  // The search type to use for this account: the requested one if its seat
  // has it, else the account's best. Throws LinkedinSearchModeUnavailableError.
  async resolveSearchMode({
    workspaceId,
    accountId,
    category,
    requestedSearchType,
  }: {
    workspaceId: string | undefined;
    accountId: string;
    category: LinkedinSearchCategory;
    requestedSearchType: unknown;
  }): Promise<ResolvedLinkedinSearchMode> {
    if (
      requestedSearchType !== undefined &&
      requestedSearchType !== null &&
      !isLinkedinSearchMode(requestedSearchType)
    ) {
      throw new LinkedinSearchModeUnavailableError(
        `searchType must be one of classic, sales_navigator, recruiter (got "${String(requestedSearchType)}")`,
      );
    }

    const linkedinProfile = await this.findStoredLinkedinProfile(
      workspaceId,
      accountId,
    );
    const resolution = resolveLinkedinSearchMode({
      requested: requestedSearchType ?? undefined,
      linkedinProfile,
      category,
    });

    if (!resolution.ok) {
      throw new LinkedinSearchModeUnavailableError(
        formatUnavailableLinkedinSearchModeMessage(
          resolution.requested,
          category,
          resolution.availability,
        ),
      );
    }

    return {
      accountId,
      mode: resolution.mode,
      availability: resolution.availability,
    };
  }

  // People search in an already-resolved mode
  async searchPeopleAuto({
    accountId,
    mode,
    searchParameters,
    cursor,
    limit,
  }: {
    accountId: string;
    mode: LinkedInSearchType;
    searchParameters: Record<string, unknown> | undefined;
    cursor?: string;
    limit?: number;
  }): Promise<LinkedInSearchResponse & { searchType: LinkedInSearchType }> {
    const request = toLinkedinSearchBody(searchParameters);
    const options = { cursor, limit };
    const result =
      mode === 'sales_navigator'
        ? await this.searchPeopleSalesNavigator(
            request as Omit<
              LinkedInSalesNavigatorPeopleSearchRequest,
              'api' | 'category'
            >,
            accountId,
            options,
          )
        : mode === 'recruiter'
          ? await this.searchPeopleRecruiter(
              request as Omit<
                LinkedInRecruiterPeopleSearchRequest,
                'api' | 'category'
              >,
              accountId,
              options,
            )
          : await this.searchPeopleClassic(
              request as Omit<
                LinkedInClassicPeopleSearchRequest,
                'api' | 'category'
              >,
              accountId,
              options,
            );

    return { ...result, searchType: mode };
  }

  // Company search in an already-resolved mode (Recruiter has none)
  async searchCompaniesAuto({
    accountId,
    mode,
    searchParameters,
    cursor,
    limit,
  }: {
    accountId: string;
    mode: LinkedInSearchType;
    searchParameters: Record<string, unknown> | undefined;
    cursor?: string;
    limit?: number;
  }): Promise<LinkedInSearchResponse & { searchType: LinkedInSearchType }> {
    const request = toLinkedinSearchBody(searchParameters);
    const options = { cursor, limit };
    const result =
      mode === 'sales_navigator'
        ? await this.searchCompaniesSalesNavigator(
            request as Omit<
              LinkedInSalesNavigatorCompaniesSearchRequest,
              'api' | 'category'
            >,
            accountId,
            options,
          )
        : await this.searchCompanies(
            request as Omit<
              LinkedInClassicCompaniesSearchRequest,
              'api' | 'category'
            >,
            accountId,
            options,
          );

    return { ...result, searchType: mode };
  }

  /**
   * Perform LinkedIn search using the Unipile API
   */
  async search(
    searchRequest: LinkedInSearchRequest,
    accountId: string,
    options: {
      cursor?: string;
      limit?: number;
      workspaceId?: string;
      start?: number;
      offset?: number;
      countSearchQuota?: boolean;
    } = {},
  ): Promise<LinkedInSearchResponse> {
    try {
      const fetcher = () =>
        this.executeUnipileSearch(searchRequest, accountId, options);

      if (!accountId.trim()) {
        return fetcher();
      }

      const parts = {
        accountId: accountId.trim(),
        searchRequest,
        cursor: options.cursor?.trim() || undefined,
        limit: options.limit,
      };

      // The request is sent as written; only the key is canonical
      return await this.providerQueryCache.getOrFetch(
        UNIPILE_SEARCH_CACHE_PREFIX,
        parts,
        fetcher,
        {
          keyParts: {
            ...parts,
            searchRequest: canonicalizeLinkedInSearchRequest(searchRequest),
          },
        },
      );
    } catch (error) {
      this.logger.error(`LinkedIn search failed exception: ${error}`);
      throw error;
    }
  }

  private async executeUnipileSearch(
    searchRequest: LinkedInSearchRequest,
    accountId: string,
    options: {
      cursor?: string;
      limit?: number;
      workspaceId?: string;
      start?: number;
      offset?: number;
      countSearchQuota?: boolean;
    },
  ): Promise<LinkedInSearchResponse> {
    return this.withSearchQuotaIfNeeded(
      accountId,
      {
        cursor: options.cursor,
        start: options.start,
        offset: options.offset,
        countSearchQuota: options.countSearchQuota,
      },
      async () => {
        // Track request if workspaceId is provided
        if (options.workspaceId) {
          const trackingResult = await this.requestTracker.trackRequest(
            options.workspaceId,
            'search',
          );

          if (!trackingResult.allowed) {
            throw new Error(
              trackingResult.warning || 'LinkedIn request limit exceeded',
            );
          }

          if (trackingResult.warning) {
            this.logger.warn(trackingResult.warning);
          }
        }

        const url = `${this.baseUrl}/api/v1/linkedin/search`;
        this.logger.debug(
          `LinkedIn search request:
          URL: ${url}
          Account ID: ${accountId}
          Options: ${JSON.stringify(options, null, 2)}
          Search Request: ${JSON.stringify(searchRequest, null, 2)}`,
        );
        const queryParams = new URLSearchParams({
          account_id: accountId,
          ...(options.cursor && { cursor: options.cursor }),
          ...(options.limit != null && { limit: options.limit.toString() }),
        });

        this.logger.log(
          `Making LinkedIn API call with URL: ${url}?${queryParams}`,
        );
        this.logger.log(
          `Request body: ${JSON.stringify(searchRequest, null, 2)}`,
        );
        const response = await this.searchWithRetry(
          url,
          queryParams,
          searchRequest,
        );
        this.logger.log(
          `LinkedIn search response: ${JSON.stringify(
            response.items.map((item) => {
              if (item.type !== 'PEOPLE') {
                return { id: item.id ?? '', type: item.type };
              }

              const jobTitles = (item.current_positions ?? [])
                .map((position) => position.role)
                .filter(Boolean);
              const currentPositions = (item.current_positions ?? []).map(
                (position) => ({
                  role: position.role,
                  company: position.company,
                  company_id: position.company_id,
                }),
              );

              return {
                id: item.id ?? '',
                name: item.name,
                headline: item.headline,
                jobTitles,
                current_positions: currentPositions,
              };
            }),
            null,
            2,
          )}`,
        );
        return response;
      },
      searchRequest,
    );
  }

  /**
   * Perform search with retry logic for 503 errors
   * Uses exponential backoff: 2s, 4s, 8s, 16s
   */
  private async searchWithRetry(
    url: string,
    queryParams: URLSearchParams,
    searchRequest: LinkedInSearchRequest,
    retryCount = 0,
    maxRetries = 1,
  ): Promise<LinkedInSearchResponse> {
    await this.enforceRequestSpacing();

    const response = await fetch(`${url}?${queryParams}`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-API-KEY': this.apiKey,
      },
      body: JSON.stringify(searchRequest),
    });

    this.logger.log(`LinkedIn API response status: ${response.status}`);

    if (response.status === 503 && retryCount < maxRetries) {
      // Exponential backoff: 2^retryCount seconds (2s, 4s, 8s, 16s)
      const backoffMs = Math.min(2000 * Math.pow(2, retryCount), 16000);
      this.logger.warn(
        `Received 503 error (Service unavailable), waiting ${backoffMs / 1000}s before retry (attempt ${retryCount + 1}/${maxRetries})`,
      );
      await this.delay(backoffMs);
      return this.searchWithRetry(
        url,
        queryParams,
        searchRequest,
        retryCount + 1,
        maxRetries,
      );
    }

    if (!response.ok) {
      const errorData: LinkedInErrorResponse = await response.json();
      this.logger.error(
        `LinkedIn API error response: ${JSON.stringify(errorData, null, 2)}`,
      );
      throw new Error(
        `LinkedIn search failed: ${errorData.title} - ${errorData.detail || 'Unknown error'}`,
      );
    }

    const data: LinkedInSearchResponse = await response.json();

    // Archive each page as it arrives, before the 24h Redis cache or any
    // parsing; cursor pages share a request body, so the cursor is the key
    await this.rawFetchArchiveService?.archive({
      provider: 'unipile',
      endpoint: 'linkedin-search',
      request: {
        url: url.replace(this.baseUrl, ''),
        query: queryParams.toString(),
        body: searchRequest,
      },
      response: data,
      pageKey: queryParams.get('cursor'),
    });
    this.logger.log(
      `LinkedIn search completed successfully. Found ${data.items.length} results (paging.total_count=${data.paging?.total_count ?? 'n/a'} page_count=${data.paging?.page_count ?? 'n/a'} cursor=${data.cursor ?? 'none'}).`,
    );

    return data;
  }

  /**
   * List LinkedIn 1st-degree connections (Unipile GET /api/v1/users/relations).
   * Returns the last `limit` relations sorted by created_at descending.
   */
  async getRelations(
    accountId: string,
    options: {
      cursor?: string;
      limit?: number | string;
      filter?: string;
    } = {},
  ): Promise<UnipileUserRelationsList> {
    const limit = clampUnipileRelationsLimit(options.limit);

    try {
      await this.enforceRequestSpacing();
      const data =
        await this.linkedinUnipileRequestService.fetchLinkedinRelations(
          accountId,
          {
            limit,
            cursor: options.cursor,
            filter: options.filter,
          },
        );

      const result = normalizeUnipileUserRelationsList(data, limit);
      this.logger.log(
        `Retrieved ${result.items.length} LinkedIn relations for account ${accountId} (cursor=${result.cursor ?? 'none'}).`,
      );
      return result;
    } catch (error) {
      this.logger.error(`Failed to list LinkedIn relations: ${error}`);
      throw error;
    }
  }

  /**
   * Get LinkedIn search parameters for a specific type
   */
  async getSearchParameters(
    type: LinkedInSearchParameterType,
    accountId: string,
    options: {
      limit?: number;
      keywords?: string;
      service?: 'CLASSIC' | 'RECRUITER' | 'SALES_NAVIGATOR';
    } = {},
  ): Promise<LinkedInSearchParametersList> {
    try {
      // Location / company / industry / other facet lookups are not a people
      // search. Keep them on the general endpoint cap so they do not consume
      // searchPerMinute / searchPerDay.
      return await withAcquiredAccountRateLimit(
        {
          provider: 'linkedin',
          accountId,
          method: 'endpoint',
        },
        async () => {
          const url = `${this.baseUrl}/api/v1/linkedin/search/parameters`;
          // Sales Nav list / geography facets need service=SALES_NAVIGATOR
          const service =
            options.service ??
            (isSalesNavigatorSearchParameterType(type)
              ? 'SALES_NAVIGATOR'
              : undefined);
          const queryParams = new URLSearchParams({
            type,
            account_id: accountId,
            ...(options.limit && { limit: options.limit.toString() }),
            ...(options.keywords && { keywords: options.keywords }),
            ...(service && { service }),
          });
          this.logger.log(
            `Query params in getSearchParameters:: ${queryParams}`,
          );

          return await this.getSearchParametersWithRetry(url, queryParams);
        },
      );
    } catch (error) {
      this.logger.error(`Failed to get LinkedIn search parameters: ${error}`);
      throw error;
    }
  }

  /**
   * Get search parameters with retry logic for 503 errors
   */
  private async getSearchParametersWithRetry(
    url: string,
    queryParams: URLSearchParams,
    retryCount = 0,
    maxRetries = 1,
  ): Promise<LinkedInSearchParametersList> {
    await this.enforceRequestSpacing();

    const response = await fetch(`${url}?${queryParams}`, {
      method: 'GET',
      headers: { 'X-API-KEY': this.apiKey },
    });

    if (response.status === 503 && retryCount < maxRetries) {
      this.logger.warn(
        `Received 503 error when getting search parameters, waiting 3 seconds before retry (attempt ${retryCount + 1}/${maxRetries})`,
      );
      await this.delay(3000);
      return this.getSearchParametersWithRetry(
        url,
        queryParams,
        retryCount + 1,
        maxRetries,
      );
    }

    if (!response.ok) {
      const errorData: LinkedInErrorResponse = await response.json();
      throw new Error(
        `Failed to get LinkedIn search parameters: ${errorData.title} - ${errorData.detail || 'Unknown error'}`,
      );
    }

    const data: LinkedInSearchParametersList = await response.json();

    await this.rawFetchArchiveService?.archive({
      provider: 'unipile',
      endpoint: 'linkedin-search-parameters',
      request: {
        url: url.replace(this.baseUrl, ''),
        query: queryParams.toString(),
      },
      response: data,
    });
    this.logger.log(
      `Retrieved ${data.items.length} LinkedIn search parameters for type: ${queryParams.get('type')}`,
    );

    return data;
  }

  /**
   * Search for people using LinkedIn Classic API (raw endpoint)
   * Uses Unipile's raw endpoint that returns HTML
   */
  async searchPeopleClassicRaw(
    request: Omit<LinkedInClassicPeopleSearchRequest, 'api' | 'category'>,
    accountId: string,
    options: {
      cursor?: string;
      limit?: number;
      start?: number;
      workspaceId?: string;
    } = {},
  ): Promise<LinkedInSearchResponse> {
    try {
      return await this.withSearchQuotaIfNeeded(
        accountId,
        {
          cursor: options.cursor,
          start: options.start,
        },
        async () => {
          // Track request if workspaceId is provided
          if (options.workspaceId) {
            const trackingResult = await this.requestTracker.trackRequest(
              options.workspaceId,
              'search',
            );

            if (!trackingResult.allowed) {
              throw new Error(
                trackingResult.warning || 'LinkedIn request limit exceeded',
              );
            }

            if (trackingResult.warning) {
              this.logger.warn(trackingResult.warning);
            }
          }

          // Build raw request (with optional start for pagination)
          const rawRequest = RawSearchRequestBuilder.buildRawRequest(
            request,
            accountId,
            {
              start: options.start,
              limit: options.limit,
            },
          );

          this.logger.log(
            `LinkedIn raw search request:: ${JSON.stringify(rawRequest, null, 2)}`,
          );

          // Call Unipile raw endpoint
          const url = `${this.baseUrl}/api/v1/linkedin`;
          await this.enforceRequestSpacing();

          const response = await fetch(url, {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              'X-API-KEY': this.apiKey,
              accept: 'application/json',
            },
            body: JSON.stringify(rawRequest),
          });

          if (!response.ok) {
            const errorData: LinkedInErrorResponse = await response.json();
            this.logger.error(
              `LinkedIn raw API error response: ${JSON.stringify(errorData, null, 2)}`,
            );
            throw new Error(
              `LinkedIn raw search failed: ${errorData.title} - ${errorData.detail || 'Unknown error'}`,
            );
          }

          // Parse response - Unipile returns JSON with HTML in data field
          const responseData = await response.json();

          await this.rawFetchArchiveService?.archive({
            provider: 'unipile',
            endpoint: 'linkedin-search-raw',
            request: rawRequest,
            response: responseData,
            pageKey: options.cursor ?? null,
          });

          const html = responseData.data || responseData;

          // Debug: log raw response for troubleshooting (length + truncated sample)
          const htmlLength = typeof html === 'string' ? html.length : 0;
          const sample =
            typeof html === 'string'
              ? html.substring(0, 2000).replace(/\s+/g, ' ')
              : JSON.stringify(responseData).substring(0, 1000);

          this.logger.log(
            `LinkedIn raw response: htmlLength=${htmlLength}, sample=${sample}`,
          );

          if (typeof html !== 'string') {
            this.logger.error('Expected HTML string in response data');
            throw new Error(
              'Invalid response format from LinkedIn raw endpoint',
            );
          }

          // Parse HTML to extract search results
          const items = this.htmlParser.parseLinkedInSearchResults(html);
          this.logger.log(
            `items in searchPeopleClassicRaw:: ${JSON.stringify(items, null, 2)}`,
          );
          this.logger.log(
            `Parsed ${items.length} LinkedIn search results from HTML`,
          );

          // Fallback: if HTML parser returned 0 results but the page is substantial (real data
          // was returned — not an empty page), the parser may be outdated. Try the JSON endpoint.
          if (items.length === 0 && htmlLength > 50000) {
            // Dump a larger HTML sample to help diagnose which selectors are needed
            const diagnosticSample =
              typeof html === 'string'
                ? html.substring(0, 10000).replace(/\s+/g, ' ')
                : '';
            this.logger.warn(
              `HTML parser returned 0 results despite ${htmlLength}-byte response. Falling back to JSON endpoint.\nDiagnostic HTML sample (first 10KB):\n${diagnosticSample}`,
            );
            const jsonRequest = {
              api: 'classic' as const,
              category: 'people' as const,
              ...request,
            };
            return this.search(jsonRequest, accountId, {
              cursor: options.cursor,
              limit: options.limit,
              workspaceId: options.workspaceId,
              countSearchQuota: false,
            });
          }

          // Build LinkedInSearchResponse
          const searchResponse: LinkedInSearchResponse = {
            object: 'LinkedinSearch',
            items: items,
            config: {
              params: request,
            },
            paging: {
              start: options.start ?? 0,
              page_count: 1,
              total_count: items.length,
            },
            cursor: null,
          };

          this.logger.log(
            `LinkedIn raw search completed successfully. Found ${items.length} results.`,
          );
          return searchResponse;
        },
      );
    } catch (error) {
      this.logger.error(`LinkedIn raw search failed exception: ${error}`);
      throw error;
    }
  }

  /**
   * Compare results between classic JSON endpoint and raw HTML endpoint
   * for a given people search query.
   */
  async comparePeopleClassicAndRaw(
    request: Omit<LinkedInClassicPeopleSearchRequest, 'api' | 'category'>,
    accountId: string,
    options: {
      cursor?: string;
      limit?: number;
      start?: number;
      workspaceId?: string;
    } = {},
  ): Promise<{
    classic: LinkedInSearchResponse;
    raw: LinkedInSearchResponse;
    comparison: {
      classicCount: number;
      rawCount: number;
      overlapById: number;
      onlyInClassic: number;
      onlyInRaw: number;
    };
  }> {
    this.logger.log(
      'Comparing LinkedIn classic JSON search vs raw HTML search for people',
    );

    const [classic, raw] = await Promise.all([
      this.searchPeopleClassic(
        { ...request, useRawEndpoint: false },
        accountId,
        {
          cursor: options.cursor,
          limit: options.limit,
          workspaceId: options.workspaceId,
        },
      ),
      this.searchPeopleClassicRaw(request, accountId, {
        start: options.start,
        limit: options.limit,
        workspaceId: options.workspaceId,
      }),
    ]);

    const classicIds = new Set(classic.items.map((item) => item.id));
    const rawIds = new Set(raw.items.map((item) => item.id));

    let overlapById = 0;
    classicIds.forEach((id) => {
      if (rawIds.has(id)) {
        overlapById += 1;
      }
    });

    const onlyInClassic = classicIds.size - overlapById;
    const onlyInRaw = rawIds.size - overlapById;

    return {
      classic,
      raw,
      comparison: {
        classicCount: classic.items.length,
        rawCount: raw.items.length,
        overlapById,
        onlyInClassic,
        onlyInRaw,
      },
    };
  }

  /**
   * Search for people using LinkedIn Classic API
   */
  async searchPeopleClassic(
    request: Omit<LinkedInClassicPeopleSearchRequest, 'api' | 'category'>,
    accountId: string,
    options: {
      cursor?: string;
      limit?: number;
      start?: number;
      workspaceId?: string;
    } = {},
  ): Promise<LinkedInSearchResponse> {
    // Check if raw endpoint should be used
    if (request.useRawEndpoint) {
      this.logger.log('Using raw LinkedIn endpoint for classic people search');
      return this.searchPeopleClassicRaw(request, accountId, options);
    }

    // Use standard classic endpoint
    const searchRequest: LinkedInClassicPeopleSearchRequest = {
      api: 'classic',
      category: 'people',
      ...request,
    };
    return this.search(searchRequest, accountId, options);
  }

  /**
   * Search for companies using LinkedIn Classic API
   */
  async searchCompanies(
    request: Omit<LinkedInClassicCompaniesSearchRequest, 'api' | 'category'>,
    accountId: string,
    options: { cursor?: string; limit?: number } = {},
  ): Promise<LinkedInSearchResponse> {
    this.logger.log(
      `Request in searchCompanies:: ${JSON.stringify(request, null, 2)}`,
    );
    const searchRequest: LinkedInClassicCompaniesSearchRequest = {
      api: 'classic',
      category: 'companies',
      ...request,
    };

    return this.search(searchRequest, accountId, options);
  }

  /**
   * Search for posts using LinkedIn Classic API
   */
  async searchPosts(
    request: Omit<LinkedInClassicPostsSearchRequest, 'api' | 'category'>,
    accountId: string,
    options: { cursor?: string; limit?: number } = {},
  ): Promise<LinkedInSearchResponse> {
    const searchRequest: LinkedInClassicPostsSearchRequest = {
      api: 'classic',
      category: 'posts',
      ...request,
    };

    return this.search(searchRequest, accountId, options);
  }

  /**
   * Search for jobs using LinkedIn Classic API
   */
  async searchJobs(
    request: Omit<LinkedInClassicJobsSearchRequest, 'api' | 'category'>,
    accountId: string,
    options: { cursor?: string; limit?: number } = {},
  ): Promise<LinkedInSearchResponse> {
    const searchRequest: LinkedInClassicJobsSearchRequest = {
      api: 'classic',
      category: 'jobs',
      ...request,
    };

    return this.search(searchRequest, accountId, options);
  }

  /**
   * Search for people using LinkedIn Sales Navigator API
   */
  async searchPeopleSalesNavigator(
    request: Omit<
      LinkedInSalesNavigatorPeopleSearchRequest,
      'api' | 'category'
    >,
    accountId: string,
    options: { cursor?: string; limit?: number } = {},
  ): Promise<LinkedInSearchResponse> {
    const normalizedRequest = normalizeSalesNavigatorPeopleSearchRequest(
      request as Record<string, unknown>,
    ) as Omit<LinkedInSalesNavigatorPeopleSearchRequest, 'api' | 'category'>;
    const searchRequest: LinkedInSalesNavigatorPeopleSearchRequest = {
      api: 'sales_navigator',
      category: 'people',
      ...normalizedRequest,
    };
    this.logger.log(
      `Request in searchPeopleSalesNavigator:: ${JSON.stringify(searchRequest, null, 2)}`,
    );
    return this.search(searchRequest, accountId, options);
  }

  /**
   * Search for companies using LinkedIn Sales Navigator API
   */
  async searchCompaniesSalesNavigator(
    request: Omit<
      LinkedInSalesNavigatorCompaniesSearchRequest,
      'api' | 'category'
    >,
    accountId: string,
    options: { cursor?: string; limit?: number } = {},
  ): Promise<LinkedInSearchResponse> {
    const normalizedRequest = normalizeSalesNavigatorCompaniesSearchRequest(
      request as Record<string, unknown>,
    ) as Omit<LinkedInSalesNavigatorCompaniesSearchRequest, 'api' | 'category'>;
    const searchRequest: LinkedInSalesNavigatorCompaniesSearchRequest = {
      api: 'sales_navigator',
      category: 'companies',
      ...normalizedRequest,
    };
    this.logger.log(
      `Request in searchCompaniesSalesNavigator:: ${JSON.stringify(searchRequest, null, 2)}`,
    );
    return this.search(searchRequest, accountId, options);
  }

  /**
   * Browse a Sales Navigator account list via Unipile v2.
   * Always sorts by date added, newest first (`DATE_ADDED` / `DESCENDING`).
   */
  async browseSalesAccountList(
    listId: string,
    accountId: string,
    options: {
      limit?: number;
      offset?: number;
    } = {},
  ): Promise<LinkedInSearchResponse> {
    return this.withSearchQuotaIfNeeded(
      accountId,
      {
        offset: options.offset,
      },
      async () => {
        await this.enforceRequestSpacing();

        const { baseUrl, apiKey } =
          this.unipileV2AccountResolver.getCredentials();
        const v2AccountId =
          await this.unipileV2AccountResolver.resolveAccountId(accountId);
        const v2ListId = toUnipileV2AccountListId(listId);
        const queryParams = new URLSearchParams();
        if (options.limit != null) {
          queryParams.set('limit', String(options.limit));
        }
        if (options.offset != null) {
          queryParams.set('offset', String(options.offset));
        }
        const query = queryParams.toString();
        const url = `${baseUrl}/v2/${encodeURIComponent(v2AccountId)}/linkedin/sales-navigator/account-lists/${encodeURIComponent(v2ListId)}${query ? `?${query}` : ''}`;
        const body = {
          sort_by: SALES_NAVIGATOR_ACCOUNT_LIST_DEFAULT_SORT_BY,
          sort_order: SALES_NAVIGATOR_ACCOUNT_LIST_DEFAULT_SORT_ORDER,
        };

        this.logger.log(
          `Browsing Sales Nav account list v2 list=${v2ListId} v1Account=${accountId} v2Account=${v2AccountId} body=${JSON.stringify(body)}`,
        );

        const response = await fetch(url, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Accept: 'application/json',
            'X-API-KEY': apiKey,
          },
          body: JSON.stringify(body),
        });

        if (!response.ok) {
          const errorData: LinkedInErrorResponse = await response.json().catch(
            () =>
              ({
                title: 'Unipile v2 browse failed',
                type: 'errors/unexpected_error',
                status: response.status,
              }) as LinkedInErrorResponse,
          );
          this.logger.error(
            `Unipile v2 account-list browse failed: ${JSON.stringify(errorData)}`,
          );
          throw new Error(
            `LinkedIn account list browse failed: ${errorData.title} - ${errorData.detail || 'Unknown error'}`,
          );
        }

        const payload = (await response.json()) as {
          data?: Array<Record<string, unknown>>;
          total_count?: number;
          next_cursor?: string | null;
        };

        await this.rawFetchArchiveService?.archive({
          provider: 'unipile',
          endpoint: 'sales-navigator-account-list',
          request: body,
          response: payload,
          pageKey: options.offset ?? null,
        });
        const data = payload.data ?? [];
        const items = data.map((item) => ({
          ...item,
          type: (item.type as string | undefined) ?? 'COMPANY',
          name:
            (typeof item.name === 'string' && item.name) ||
            (typeof item.display_name === 'string' && item.display_name) ||
            '',
        })) as LinkedInSearchResponse['items'];

        return {
          object: 'LinkedinSearch',
          items,
          config: {
            params: {
              api: 'sales_navigator',
              category: 'companies',
            },
          },
          paging: {
            start: options.offset ?? 0,
            page_count: items.length,
            total_count: payload.total_count ?? items.length,
          },
          cursor: payload.next_cursor ?? null,
        };
      },
    );
  }

  /**
   * Search for people using LinkedIn Recruiter API
   */
  async searchPeopleRecruiter(
    request: Omit<LinkedInRecruiterPeopleSearchRequest, 'api' | 'category'>,
    accountId: string,
    options: { cursor?: string; limit?: number } = {},
  ): Promise<LinkedInSearchResponse> {
    const searchRequest: LinkedInRecruiterPeopleSearchRequest = {
      api: 'recruiter',
      category: 'people',
      ...request,
    };
    this.logger.log(
      `Request in searchPeopleRecruiter:: ${JSON.stringify(searchRequest, null, 2)}`,
    );
    return this.search(searchRequest, accountId, options);
  }

  /**
   * Unipile Recruiter has no companies category. Run classic/premium company
   * search on the Recruiter-connected account.
   */
  async searchCompaniesRecruiter(
    request: Omit<LinkedInClassicCompaniesSearchRequest, 'api' | 'category'>,
    accountId: string,
    options: { cursor?: string; limit?: number } = {},
  ): Promise<LinkedInSearchResponse> {
    this.logger.log(
      'Recruiter company search falls through to classic/premium company search on the Recruiter Unipile account',
    );

    return this.searchCompanies(request, accountId, options);
  }

  /**
   * Search using a LinkedIn URL
   */
  async searchFromUrl(
    url: string,
    accountId: string,
    options: { cursor?: string; limit?: number } = {},
  ): Promise<LinkedInSearchResponse> {
    const searchRequest: LinkedInSearchFromUrlRequest = { url };
    this.logger.log(
      `Request in searchFromUrl:: ${JSON.stringify(searchRequest, null, 2)}`,
    );
    return this.search(searchRequest, accountId, options);
  }

  /**
   * Continue search using cursor
   */
  async searchWithCursor(
    cursor: string,
    accountId: string,
    options: { limit?: number } = {},
  ): Promise<LinkedInSearchResponse> {
    const searchRequest: LinkedInSearchWithCursorRequest = { cursor };
    return this.search(searchRequest, accountId, {
      ...options,
      countSearchQuota: false,
    });
  }

  /**
   * Get location parameters for search
   */
  async getLocationParameters(
    accountId: string,
    keywords?: string,
    limit?: number,
  ): Promise<LinkedInSearchParametersList> {
    return this.getSearchParameters('LOCATION', accountId, { keywords, limit });
  }

  /**
   * Get industry parameters for search
   */
  async getIndustryParameters(
    accountId: string,
    keywords?: string,
    limit?: number,
  ): Promise<LinkedInSearchParametersList> {
    return this.getSearchParameters('INDUSTRY', accountId, { keywords, limit });
  }

  /**
   * Get company parameters for search
   */
  async getCompanyParameters(
    accountId: string,
    keywords?: string,
    limit?: number,
  ): Promise<LinkedInSearchParametersList> {
    return this.getSearchParameters('COMPANY', accountId, { keywords, limit });
  }

  /**
   * Get school parameters for search
   */
  async getSchoolParameters(
    accountId: string,
    keywords?: string,
    limit?: number,
  ): Promise<LinkedInSearchParametersList> {
    return this.getSearchParameters('SCHOOL', accountId, { keywords, limit });
  }

  /**
   * Get job title parameters for search
   */
  async getJobTitleParameters(
    accountId: string,
    keywords?: string,
    limit?: number,
  ): Promise<LinkedInSearchParametersList> {
    return this.getSearchParameters('JOB_TITLE', accountId, {
      keywords,
      limit,
    });
  }

  /**
   * Get skill parameters for search
   */
  async getSkillParameters(
    accountId: string,
    keywords?: string,
    limit?: number,
  ): Promise<LinkedInSearchParametersList> {
    return this.getSearchParameters('SKILL', accountId, { keywords, limit });
  }

  /**
   * Get people parameters for search
   */
  async getPeopleParameters(
    accountId: string,
    keywords?: string,
    limit?: number,
  ): Promise<LinkedInSearchParametersList> {
    return this.getSearchParameters('PEOPLE', accountId, { keywords, limit });
  }

  /**
   * Get connections parameters for search
   */
  async getConnectionsParameters(
    accountId: string,
    keywords?: string,
    limit?: number,
  ): Promise<LinkedInSearchParametersList> {
    return this.getSearchParameters('CONNECTIONS', accountId, {
      keywords,
      limit,
    });
  }

  /**
   * Get saved searches parameters for Sales Navigator
   */
  async getSavedSearchesParameters(
    accountId: string,
    limit?: number,
  ): Promise<LinkedInSearchParametersList> {
    return this.getSearchParameters('SAVED_SEARCHES', accountId, { limit });
  }

  /**
   * Get recent searches parameters for Sales Navigator
   */
  async getRecentSearchesParameters(
    accountId: string,
    limit?: number,
  ): Promise<LinkedInSearchParametersList> {
    return this.getSearchParameters('RECENT_SEARCHES', accountId, { limit });
  }

  /**
   * Get Sales Navigator lead (people) lists for the connected account
   */
  async getLeadListsParameters(
    accountId: string,
    options: { keywords?: string; limit?: number } = {},
  ): Promise<LinkedInSearchParametersList> {
    return this.getSearchParameters('LEAD_LISTS', accountId, options);
  }

  /**
   * Get Sales Navigator account (company) lists for the connected account
   */
  async getAccountListsParameters(
    accountId: string,
    options: { keywords?: string; limit?: number } = {},
  ): Promise<LinkedInSearchParametersList> {
    return this.getSearchParameters('ACCOUNT_LISTS', accountId, options);
  }

  /**
   * Get groups parameters for search
   */
  async getGroupsParameters(
    accountId: string,
    keywords?: string,
    limit?: number,
  ): Promise<LinkedInSearchParametersList> {
    return this.getSearchParameters('GROUPS', accountId, { keywords, limit });
  }

  /**
   * Get department parameters for Sales Navigator
   */
  async getDepartmentParameters(
    accountId: string,
    keywords?: string,
    limit?: number,
  ): Promise<LinkedInSearchParametersList> {
    return this.getSearchParameters('DEPARTMENT', accountId, {
      keywords,
      limit,
    });
  }

  /**
   * Get persona parameters for Sales Navigator
   */
  async getPersonaParameters(
    accountId: string,
    keywords?: string,
    limit?: number,
  ): Promise<LinkedInSearchParametersList> {
    return this.getSearchParameters('PERSONA', accountId, { keywords, limit });
  }

  /**
   * Get technologies parameters for Sales Navigator
   */
  async getTechnologiesParameters(
    accountId: string,
    keywords?: string,
    limit?: number,
  ): Promise<LinkedInSearchParametersList> {
    return this.getSearchParameters('TECHNOLOGIES', accountId, {
      keywords,
      limit,
    });
  }

  /**
   * Get postal code parameters for Sales Navigator
   */
  async getPostalCodeParameters(
    accountId: string,
    keywords?: string,
    limit?: number,
  ): Promise<LinkedInSearchParametersList> {
    return this.getSearchParameters('POSTAL_CODE', accountId, {
      keywords,
      limit,
    });
  }

  /**
   * Get hiring projects parameters for Recruiter
   */
  async getHiringProjectsParameters(
    accountId: string,
    keywords?: string,
    limit?: number,
  ): Promise<LinkedInSearchParametersList> {
    return this.getSearchParameters('HIRING_PROJECTS', accountId, {
      keywords,
      limit,
    });
  }

  /**
   * Get saved filters parameters for Recruiter
   */
  async getSavedFiltersParameters(
    accountId: string,
    keywords?: string,
    limit?: number,
  ): Promise<LinkedInSearchParametersList> {
    return this.getSearchParameters('SAVED_FILTERS', accountId, {
      keywords,
      limit,
    });
  }

  /**
   * Fetch company employees via Apify LinkedIn company profile scraper actor (not Unipile).
   * Returns the same CandidateTableRow shape as Unipile LinkedIn people search (org chart path).
   */
  async fetchCompanyEmployeesViaApifyActor(
    params: LinkedInCompanyProfileApifyFetchParams,
  ): Promise<CandidateTableRow[]> {
    if (!this.apifyService.isConfigured()) {
      throw new Error('Apify is not configured (set APIFY_API_TOKEN)');
    }
    console.log('params for org chart build', params);

    const maxItems = Math.min(Math.max(1, params.maxItems), 10000);
    const input: Record<string, unknown> = {
      companies: [params.linkedinCompanyUrl.trim()],
      maxItems,
      profileScraperMode: params.profileScraperMode ?? 'Full ($8 per 1k)',
      companyBatchMode: params.companyBatchMode ?? 'all_at_once',
    };

    if (params.searchQuery?.trim()) {
      input.searchQuery = params.searchQuery.trim();
    }
    if (params.jobTitles?.length) {
      input.jobTitles = params.jobTitles.slice(0, 20);
    }
    if (params.locations?.length) {
      input.locations = params.locations.slice(0, 20);
    }

    this.logger.log(
      `Apify company profile scraper: actor=${LINKEDIN_COMPANY_PROFILE_SCRAPER_ACTOR_ID}, companies=${JSON.stringify(input.companies)}, maxItems=${maxItems}`,
    );
    console.log(
      'Apify company profile scraper: actor=${LINKEDIN_COMPANY_PROFILE_SCRAPER_ACTOR_ID}, companies=${JSON.stringify(input.companies)}, maxItems=${maxItems}',
    );
    await params.onProgress?.(
      `Apify actor ${LINKEDIN_COMPANY_PROFILE_SCRAPER_ACTOR_ID} configured for company employee scrape.`,
    );

    const apifyResult =
      await this.apifyService.runActorAndListDatasetItemsDetailed(
        LINKEDIN_COMPANY_PROFILE_SCRAPER_ACTOR_ID,
        input,
        params.onProgress
          ? {
              onRunLogProgress: async ({
                newLines,
              }: ApifyRunLogProgressArgs) => {
                for (const line of newLines) {
                  const raw = line.trim();
                  if (!raw || isApifyLogLineNoiseForOrgChartProgress(raw)) {
                    continue;
                  }
                  const withoutTs = stripApifyLogLineTimestamp(raw);
                  const display =
                    withoutTs.length > 320
                      ? `${withoutTs.slice(0, 317)}...`
                      : withoutTs;
                  await params.onProgress?.(display);
                }
              },
              pollIntervalMs: 2500,
            }
          : undefined,
      );

    if (apifyResult?.run) {
      await params.onProgress?.(
        `Apify run ${apifyResult.run.runId} finished with status ${apifyResult.run.status}.`,
      );
    }

    if (!params.onProgress) {
      const logLines = (apifyResult?.logText ?? '')
        .split('\n')
        .map((line) => line.trim())
        .filter(Boolean)
        .slice(-3);
      console.log('Log Lines : ', logLines);
      for (const line of logLines) {
        this.logger.debug(`Apify log tail: ${line.slice(0, 220)}`);
      }
    }

    if (!apifyResult) {
      throw new Error(
        'Apify company profile scraper did not return a result (run failed, timed out, or APIFY_API_TOKEN missing).',
      );
    }

    const rows = apifyResult.items ?? null;

    if (!rows?.length) {
      return [];
    }

    return this.apifyLinkedInCompanyProfileTransformer.transformApifyRowsToTableFormat(
      rows,
      {
        defaultCompanyName: params.defaultCompanyName,
        companyLinkedinUrl:
          params.companyLinkedinUrl ?? params.linkedinCompanyUrl.trim(),
      },
    );
  }

  /**
   * Fetch employees via a “company employees search” actor that supports querying
   * current and past employees separately (currentCompanies / pastCompanies).
   *
   * Matches the response format you shared in output-apify-blume-*.json.
   *
   * Guardrails:
   * - maxProfiles defaults to 2500; hard-capped at 10000.
   * - caller can set maxProfiles=1000 to “fetch all” within practical limits.
   */
  async fetchCompanyEmployeesViaApifyEmployeeSearchActor(
    params: ApifyEmployeeSearchFetchParams,
  ): Promise<CandidateTableRow[]> {
    if (!this.apifyService.isConfigured()) {
      throw new Error('Apify is not configured (set APIFY_API_TOKEN)');
    }

    const actorId =
      params.actorId?.trim() ||
      process.env.APIFY_LINKEDIN_EMPLOYEE_SEARCH_ACTOR_ID?.trim() ||
      'M2FMdjRVeF1HPGFcc';

    const maxProfilesRaw =
      typeof params.maxProfiles === 'number' &&
      Number.isFinite(params.maxProfiles)
        ? params.maxProfiles
        : 2500;
    const maxItems = Math.min(Math.max(1, Math.floor(maxProfilesRaw)), 10000);
    const startPage =
      typeof params.startPage === 'number' && Number.isFinite(params.startPage)
        ? Math.max(1, Math.floor(params.startPage))
        : 1;

    const companyUrl = params.linkedinCompanyUrl.trim().replace(/\/+$/, '');
    const input: Record<string, unknown> = {
      autoQuerySegmentation: false,
      maxItems,
      profileScraperMode: params.profileScraperMode ?? 'Full',
      recentlyChangedJobs: false,
      recentlyPostedOnLinkedIn: false,
      startPage,
      ...(params.employment === 'current'
        ? { currentCompanies: [companyUrl] }
        : { pastCompanies: [companyUrl] }),
    };

    this.logger.log(
      `Apify employee search: actor=${actorId}, employment=${params.employment}, company=${companyUrl}, maxItems=${maxItems}`,
    );
    await params.onProgress?.(
      `Apify employee search (${params.employment}): actor ${actorId} configured (maxItems=${maxItems}).`,
    );

    const apifyResult =
      await this.apifyService.runActorAndListDatasetItemsDetailed(
        actorId,
        input,
        params.onProgress
          ? {
              onRunLogProgress: async ({
                newLines,
              }: ApifyRunLogProgressArgs) => {
                for (const line of newLines) {
                  const raw = line.trim();
                  if (!raw || isApifyLogLineNoiseForOrgChartProgress(raw)) {
                    continue;
                  }
                  const withoutTs = stripApifyLogLineTimestamp(raw);
                  const display =
                    withoutTs.length > 320
                      ? `${withoutTs.slice(0, 317)}...`
                      : withoutTs;
                  await params.onProgress?.(display);
                }
              },
              pollIntervalMs: 2500,
            }
          : undefined,
      );

    const rows = apifyResult?.items ?? null;
    if (!rows?.length) {
      return [];
    }

    return this.apifyLinkedInCompanyProfileTransformer.transformApifyRowsToTableFormat(
      rows,
      {
        defaultCompanyName: params.defaultCompanyName,
        companyLinkedinUrl: params.companyLinkedinUrl ?? companyUrl,
      },
    );
  }

  /**
   * Convenience wrapper: fetch BOTH current + past employees and return a single
   * deduped list (best-effort).
   */
  async fetchCompanyEmployeesViaApifyEmployeeSearchActorCurrentAndPast(
    params: Omit<ApifyEmployeeSearchFetchParams, 'employment'> & {
      maxProfiles?: number;
      actorId?: string;
    },
  ): Promise<{
    current: CandidateTableRow[];
    past: CandidateTableRow[];
  }> {
    const current = await this.fetchCompanyEmployeesViaApifyEmployeeSearchActor(
      {
        ...params,
        employment: 'current',
      },
    );
    const past = await this.fetchCompanyEmployeesViaApifyEmployeeSearchActor({
      ...params,
      employment: 'past',
    });
    return { current, past };
  }

  private async withSearchQuotaIfNeeded<T>(
    accountId: string,
    input: LinkedInSearchQuotaInput,
    fn: () => Promise<T>,
    searchRequest?: LinkedInSearchRequest,
  ): Promise<T> {
    const cursor =
      input.cursor ??
      (isLinkedInSearchCursorRequest(searchRequest)
        ? searchRequest.cursor
        : undefined);

    if (
      !shouldCountLinkedInSearchQuota({
        ...input,
        cursor,
      })
    ) {
      return fn();
    }

    return withAcquiredAccountRateLimit(
      {
        provider: 'linkedin',
        accountId,
        method: 'search',
      },
      fn,
    );
  }

  private async enforceRequestSpacing(): Promise<void> {
    const schedule = async (): Promise<void> => {
      const now = Date.now();
      const elapsed = now - this.lastRequestTimestamp;

      if (elapsed < this.minRequestIntervalMs) {
        await this.delay(this.minRequestIntervalMs - elapsed);
      }

      this.lastRequestTimestamp = Date.now();
    };

    this.requestLock = this.requestLock.then(schedule, schedule);
    await this.requestLock;
  }

  private delay(ms: number): Promise<void> {
    if (ms <= 0) {
      return Promise.resolve();
    }

    return new Promise((resolve) => setTimeout(resolve, ms));
  }
}
