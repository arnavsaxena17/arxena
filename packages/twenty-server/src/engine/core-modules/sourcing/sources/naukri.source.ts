import { Injectable, Logger, Optional } from '@nestjs/common';

import { isNonEmptyString } from '@sniptt/guards';
import { type PersonCandidateDraft } from 'twenty-shared';

import { InjectCacheStorage } from 'src/engine/core-modules/cache-storage/decorators/cache-storage.decorator';
import { CacheStorageService } from 'src/engine/core-modules/cache-storage/services/cache-storage.service';
import { CacheStorageNamespace } from 'src/engine/core-modules/cache-storage/types/cache-storage-namespace.enum';
import { DataSourceTransformerFactoryService } from 'src/engine/core-modules/candidate-data-sources/services/data-source-transformer-factory.service';
import { buildComputerSessionId } from 'src/engine/core-modules/computer/utils/build-computer-session-id.util';
import {
  naukriSandboxEnrichingKey,
  naukriSandboxPagingKey,
} from 'src/engine/core-modules/sourcing/enrich/sourcing-enrich-passes.constants';
import {
  SourcingLookOnlyResult,
  SourcingQueryRefusedError,
  type SourcingPage,
  type SourcingPageRequest,
} from 'src/engine/core-modules/sourcing/sources/sourcing-page.type';
import { NaukriAccountService } from 'src/engine/core-modules/naukri-mfa/services/naukri-account.service';
import { RawFetchArchiveService } from 'src/engine/core-modules/raw-fetch-archive/raw-fetch-archive.service';
import { naukriDraftToOutreachRow } from 'src/engine/core-modules/tool/tools/save-naukri-profile-tool/naukri-draft-to-outreach-row.util';
import { NaukriSandboxBrowserService } from 'src/engine/core-modules/tool/tools/save-naukri-profile-tool/naukri-sandbox-browser.service';
import { NaukriSessionGuardService } from 'src/engine/core-modules/sourcing/sources/naukri-session-guard.service';
import {
  RESDEX_LARGE_POOL,
  type ResdexSearch,
} from 'src/engine/core-modules/sourcing/sources/utils/resdex-search.util';

export const NAUKRI_PAGE_SIZE = 160;
// Longer lists go without links, or the result is too large to show the agent
const LINKED_PEOPLE_MAX = 40;
const PERSON_LINE_MAX_CHARS = 80;

type NaukriVariant = 'resdex' | 'hiring';

// The extension opening pass profiles shares the sandbox browser with paging
const ENRICHING_WAIT_MS = 120_000;
const PAGING_LOCK_TTL_MS = 5 * 60_000;

// Failures of the page, not of the request: the list half loaded, a menu did
// not open, no file arrived, the sandbox command was cut off. Loading the page
// again usually clears them, so the agent is told only when that fails too.
const PAGE_GLITCHES = new Set([
  'PAGE_SIZE_NOT_SET',
  'NO_LISTING_RESPONSE',
  'NO_PAGE_CONTROL',
  'NO_SELECT_ALL',
  'SELECT_ALL_FAILED',
  'NO_DOWNLOAD_BUTTON',
  'NO_DOWNLOAD',
  'BAD_EXCEL',
  'BAD_EXCEL_JSON',
  'BAD_LISTING_JSON',
  'READ_FAILED',
  'SCRIPT_FAILED',
  'BAD_SCRIPT_OUTPUT',
  'CDP_UNAVAILABLE',
  'NO_FOLDER_REQUEST',
  'INBOX_FAILED',
]);
const PAGE_ATTEMPTS = 3;

class NaukriPageError extends SourcingQueryRefusedError {
  constructor(
    message: string,
    readonly code: string | null | undefined,
  ) {
    super(message);
  }
}

const LOGIN_HELP =
  'Log in again (Naukri login, MFA QR, in the computer skill), reopen the search or applies list, then resume with resumeQueryId.';

// The next page, or undefined once the pool is read: an empty page, a short
// page, or the provider total reached
export const nextNaukriPage = (
  pageNo: number,
  rowsOnPage: number,
  total: number | null | undefined,
): number | undefined => {
  if (rowsOnPage === 0 || rowsOnPage < NAUKRI_PAGE_SIZE) {
    return undefined;
  }

  if (typeof total === 'number' && pageNo * NAUKRI_PAGE_SIZE >= total) {
    return undefined;
  }

  return pageNo + 1;
};

// A saved position names its search ("6|<sidGroupId>"): without it a resumed
// query would read whichever search is open now. It names its account too
// ("6|<sidGroupId>|<accountId>"), because a search exists only in the account
// that ran it, whatever account the chat has moved on to.
const parsePageToken = (
  token: string | number | undefined,
): {
  pageNo: number;
  search: string | undefined;
  accountId: string | undefined;
} => {
  const [page, search, accountId] = String(token ?? 1).split('|');

  return {
    pageNo: Number(page),
    search: search || undefined,
    accountId: accountId || undefined,
  };
};

const withAccount = (page: SourcingPage, accountId: string): SourcingPage => ({
  ...page,
  normalized: {
    ...page.normalized,
    // The profile links open only in the account that found them
    rows: page.normalized.rows.map((row) => ({
      ...row,
      otherFields: { ...(row.otherFields ?? {}), naukriAccountId: accountId },
    })),
  },
  ...(page.nextPageToken !== undefined && {
    nextPageToken: `${page.nextPageToken}${
      String(page.nextPageToken).includes('|') ? '' : '|'
    }|${accountId}`,
  }),
});

const searchUrlKey = (search: string): string => `naukri-search-url:${search}`;

// The part of an applies list's address that names the job
const hiringJobPath = (url: string): string | undefined =>
  /hiring\/\d+\/applies/.exec(url)?.[0];

// A pasted search URL picks its tab by sid; any other text is matched as is
const tabFilterOf = (url: string | undefined): string | undefined => {
  if (url === undefined || url.trim() === '') {
    return undefined;
  }

  const sid = /(?:^|[?&])sid=([^&]+)/.exec(url.trim())?.[1];

  return sid ?? url.trim();
};

// The agent can fix these by changing the search; the rest are the page's
const RESDEX_FIELD_HINTS: Record<string, string> = {
  LOCATION_NOT_FOUND:
    'Naukri has no location suggestion with exactly that name',
  COMPANY_NOT_FOUND: 'Naukri has no company suggestion with exactly that name',
  EXCLUDE_COMPANY_NOT_FOUND:
    'Naukri has no company suggestion with exactly that name to exclude',
  ACTIVE_IN_OPTION_NOT_FOUND: 'The Active in dropdown has no such option',
  SEARCH_DID_NOT_RUN:
    'Search was pressed but no results opened; the form may have refused a value',
};

export const resdexSearchFailureMessage = ({
  error,
  detail,
  offered,
  steps,
}: {
  error: string;
  detail?: string;
  offered?: string[];
  steps?: string[];
}): string => {
  // With no options read, the dropdown did not open: the value is not at fault
  const hint =
    error === 'ACTIVE_IN_OPTION_NOT_FOUND' && !offered?.length
      ? undefined
      : RESDEX_FIELD_HINTS[error];
  const choices =
    offered !== undefined && offered.length > 0
      ? ` Naukri offered: ${offered.join(' | ')}. Pass one of them as written.`
      : '';

  if (hint !== undefined) {
    return `${hint}${detail !== undefined ? ` ("${detail}")` : ''}.${choices} Nothing was read.`;
  }

  return `Could not fill the Resdex form (${error}${detail !== undefined ? `: ${detail}` : ''}; done: ${(steps ?? []).join(', ') || 'nothing'}). Nothing was read. Retry once; if it fails again, fill the form with the computer tool and call search_naukri_resdex again with no search fields.`;
};

// The recruiter's own Naukri session in the computer sandbox: Resdex reads the
// open search's listing response, Hiring downloads each applies page's Excel
// (the only place applicants' email and phone appear). 160 rows a page.
const SEARCH_GROUP_TTL_MS = 7 * 24 * 60 * 60_000;

// The sid a query was started with changes when the page size does; its
// sidGroupId does not, so later pages and resumed queries follow the group
const searchGroupKey = (filter: string): string =>
  `naukri-search-group:${filter}`;

@Injectable()
export class NaukriSource {
  private readonly logger = new Logger(NaukriSource.name);

  constructor(
    private readonly naukriSandboxBrowserService: NaukriSandboxBrowserService,
    private readonly naukriSessionGuardService: NaukriSessionGuardService,
    private readonly dataSourceTransformerFactory: DataSourceTransformerFactoryService,
    @InjectCacheStorage(CacheStorageNamespace.EngineOutreachCommand)
    private readonly cache: CacheStorageService,
    private readonly naukriAccountService: NaukriAccountService,
    @Optional()
    private readonly rawFetchArchiveService?: RawFetchArchiveService,
  ) {}

  // Pause between pages like a recruiter paging by hand; a property so tests
  // can skip it
  waitBetweenPages = (): Promise<void> =>
    new Promise((resolve) => setTimeout(resolve, 1000 + Math.random() * 3000));

  isConfigured(): boolean {
    return this.naukriSandboxBrowserService.isEnabled();
  }

  async fetchPage(request: SourcingPageRequest): Promise<SourcingPage> {
    const { workspaceId, workspaceMemberId, threadId } = request.context;
    const asked = request.query.naukriAccountId;
    const resolution = await this.naukriAccountService.resolve({
      workspaceId,
      workspaceMemberId,
      threadId,
      accountId: parsePageToken(request.pageToken).accountId ?? asked,
    });

    if (
      resolution.outcome === 'AMBIGUOUS' ||
      resolution.outcome === 'NOT_FOUND'
    ) {
      throw new SourcingQueryRefusedError(
        `${resolution.message} Nothing was read.`,
      );
    }

    if (resolution.outcome === 'NONE') {
      return this.fetchAccountPage(request);
    }

    const accountId = resolution.account.id;

    if (asked !== undefined && request.pageToken === undefined) {
      await this.naukriAccountService.select({
        workspaceId,
        workspaceMemberId,
        threadId,
        accountId,
      });
    }

    return withAccount(
      await this.fetchAccountPage({
        ...request,
        query: { ...request.query, naukriAccountId: accountId },
      }),
      accountId,
    );
  }

  // One page from the desktop of query.naukriAccountId, or from the member's
  // own desktop when no login is stored
  private async fetchAccountPage(
    request: SourcingPageRequest,
  ): Promise<SourcingPage> {
    // Queries saved before the variant was fixed by the tool may lack one
    const variant: NaukriVariant =
      request.variant === 'hiring' ? 'hiring' : 'resdex';

    if (!this.isConfigured()) {
      throw new SourcingQueryRefusedError(
        'Naukri needs the computer sandbox. Open Naukri with the computer tool and log in first.',
      );
    }

    const { pageNo, search } = parsePageToken(request.pageToken);
    const sessionId = buildComputerSessionId({
      workspaceId: request.context.workspaceId,
      workspaceMemberId: request.context.workspaceMemberId,
      threadId: request.context.threadId,
      naukriAccountId: request.query.naukriAccountId,
    });
    const filter = tabFilterOf(request.query.url);
    const searchGroup =
      filter !== undefined && variant === 'resdex'
        ? await this.cache.get<string>(searchGroupKey(filter))
        : undefined;
    const tabUrlContains = search ?? searchGroup ?? filter;

    if (request.pageToken !== undefined) {
      await this.waitBetweenPages();
    }

    // A typed search is run once, on its first page; later pages and resumed
    // queries follow its search group like any open search
    const resdexSearch =
      variant === 'resdex' && request.pageToken === undefined
        ? request.query.resdex
        : undefined;
    const fetchFirstOrNext = async (): Promise<SourcingPage> =>
      this.fetchPageWithRetries(
        variant,
        pageNo,
        resdexSearch !== undefined
          ? await this.runResdexSearch(resdexSearch, sessionId, request)
          : tabUrlContains,
        sessionId,
        request,
      );

    if (sessionId === undefined) {
      return fetchFirstOrNext();
    }

    await this.takeTurn(sessionId);
    await this.waitForEnrichment(sessionId);
    await this.cache.set(
      naukriSandboxPagingKey(sessionId),
      'paging',
      PAGING_LOCK_TTL_MS,
    );

    try {
      return await fetchFirstOrNext();
    } finally {
      await this.cache.del(naukriSandboxPagingKey(sessionId));
    }
  }

  // Fills and runs the Resdex form; returns what names the new search's tab.
  // A value Naukri does not take is refused with what it offered instead.
  private async runResdexSearch(
    search: ResdexSearch,
    sessionId: string | undefined,
    request: SourcingPageRequest,
  ): Promise<string | undefined> {
    const result = await this.naukriSandboxBrowserService.runResdexSearch(
      search,
      sessionId,
    );

    if (!result.ok) {
      throw new SourcingQueryRefusedError(
        result.error === 'NAUKRI_LOGGED_OUT'
          ? await this.loggedOutMessage(request)
          : resdexSearchFailureMessage(result),
      );
    }

    const searchGroup = result.sidGroupId || result.sid || undefined;

    if (searchGroup !== undefined) {
      await this.cache.set(
        searchUrlKey(searchGroup),
        result.url,
        SEARCH_GROUP_TTL_MS,
      );
    }

    const total = result.totalResumes;

    if (search.countOnly === true) {
      throw await this.lookOnly(
        total ?? null,
        result.url,
        searchGroup,
        sessionId,
        request,
      );
    }

    if (
      typeof total === 'number' &&
      total > RESDEX_LARGE_POOL &&
      search.acceptLargePool !== true
    ) {
      throw new SourcingQueryRefusedError(
        `The search matches ${total} profiles, more than ${RESDEX_LARGE_POOL}: most of them will not fit and every one read is judged. Nobody was read. Narrow it (a tighter designation, more specific keywords, the salary floor, activeIn, companies) or pass acceptLargePool: true to read up to 2,000.`,
      );
    }

    return searchGroup;
  }

  // Who a countOnly search matched, first page only
  private async lookOnly(
    matches: number | null,
    searchUrl: string,
    searchGroup: string | undefined,
    sessionId: string | undefined,
    request: SourcingPageRequest,
  ): Promise<SourcingLookOnlyResult> {
    const counted = `The search matches ${matches ?? 'an unknown number of'} profiles. Nobody was saved.`;

    if (matches === 0 || (matches ?? 0) > RESDEX_LARGE_POOL) {
      return new SourcingLookOnlyResult(
        matches === 0
          ? counted
          : `${counted} Too many to list: narrow the search to see names.`,
        { matches, searchUrl },
        [],
      );
    }

    try {
      const page = await this.fetchPageWithRetries(
        'resdex',
        1,
        searchGroup,
        sessionId,
        request,
      );
      const { naukriAccountId } = request.query;
      const { rows } = (
        naukriAccountId === undefined
          ? page
          : withAccount(page, naukriAccountId)
      ).normalized;
      const withLinks = rows.length <= LINKED_PEOPLE_MAX;

      return new SourcingLookOnlyResult(
        `${counted} ${
          rows.length < (matches ?? 0)
            ? `people lists the first ${rows.length}: someone missing here may be further down, so narrow the search.`
            : 'people lists every one: someone missing here is not in this search.'
        } To source them, run it again with countOnly: false.`,
        {
          matches,
          searchUrl,
          people: rows.map((row) => {
            const years = row.otherFields?.inferredYearsExperience;
            const person = [row.name, row.title, row.companyName, row.location]
              .filter(isNonEmptyString)
              .join(' | ')
              .slice(0, PERSON_LINE_MAX_CHARS);
            const line =
              typeof years === 'number' ? `${person} | ${years} yrs` : person;

            return withLinks
              ? { person: line, profileUrl: row.otherFields?.profileUrl }
              : line;
          }),
        },
        rows,
      );
    } catch (error) {
      // The count is still an answer when the list cannot be read
      return new SourcingLookOnlyResult(
        `${counted} The names could not be read (${error instanceof Error ? error.message : String(error)}). The results are open in the browser: read them with computer.`,
        { matches, searchUrl },
      );
    }
  }

  // One search at a time per browser: two at once type into the same form
  private async takeTurn(sessionId: string): Promise<void> {
    const deadline = Date.now() + PAGING_LOCK_TTL_MS;

    while (
      !(await this.cache.setIfAbsent(
        naukriSandboxPagingKey(sessionId),
        'paging',
        PAGING_LOCK_TTL_MS,
      ))
    ) {
      if (Date.now() >= deadline) {
        throw new SourcingQueryRefusedError(
          'Another search is still running in this Naukri browser. Nothing was read. Wait for its result, then send this one again.',
        );
      }

      await new Promise((resolve) => setTimeout(resolve, 3000));
    }
  }

  private async waitForEnrichment(sessionId: string): Promise<void> {
    const deadline = Date.now() + ENRICHING_WAIT_MS;

    while (
      Date.now() < deadline &&
      (await this.cache.get(naukriSandboxEnrichingKey(sessionId))) !== undefined
    ) {
      await new Promise((resolve) => setTimeout(resolve, 3000));
    }
  }

  private async fetchPageWithRetries(
    variant: NaukriVariant,
    pageNo: number,
    tabUrlContains: string | undefined,
    sessionId: string | undefined,
    request: SourcingPageRequest,
  ): Promise<SourcingPage> {
    for (let attempt = 1; ; attempt += 1) {
      try {
        // Each retry can take minutes; the lock must outlive the attempt
        if (attempt > 1 && sessionId !== undefined) {
          await this.cache.set(
            naukriSandboxPagingKey(sessionId),
            'paging',
            PAGING_LOCK_TTL_MS,
          );
        }

        return await this.fetchVariantPage(
          variant,
          pageNo,
          tabUrlContains,
          sessionId,
          request,
          attempt > 1,
        );
      } catch (error) {
        if (
          !(error instanceof NaukriPageError) ||
          !PAGE_GLITCHES.has(error.code ?? 'PAGE_SIZE_NOT_SET') ||
          attempt >= PAGE_ATTEMPTS
        ) {
          throw error;
        }

        this.logger.warn(
          `Naukri ${variant} page ${pageNo}, attempt ${attempt} of ${PAGE_ATTEMPTS} failed (${error.code}); reloading the page`,
        );
        await this.waitBetweenPages();
      }
    }
  }

  // The address to open when the search's tab is gone
  private async savedSearchUrl(
    tabUrlContains: string | undefined,
    request: SourcingPageRequest,
  ): Promise<string | undefined> {
    const saved =
      tabUrlContains !== undefined
        ? await this.cache.get<string>(searchUrlKey(tabUrlContains))
        : undefined;
    const asked = request.query.url?.trim();

    return saved ?? (asked?.startsWith('https://') ? asked : undefined);
  }

  private async fetchVariantPage(
    variant: NaukriVariant,
    pageNo: number,
    tabUrlContains: string | undefined,
    sessionId: string | undefined,
    request: SourcingPageRequest,
    reload: boolean,
  ): Promise<SourcingPage> {
    // The Others folder has no Excel and no page-size control: the list is
    // replayed at 160 rows a page, so the page-size check does not apply
    if (variant === 'hiring' && request.query.folder === 'others') {
      return this.fetchHiringFolderPage(
        'others',
        pageNo,
        tabUrlContains,
        sessionId,
        request,
      );
    }

    // Checked every page: a relogin or a new tab resets the size to 40, and
    // paging at 40 would skip rows under the 160-row page numbers
    const pageSize = await this.naukriSandboxBrowserService.setPageSize(
      {
        portal: variant,
        size: NAUKRI_PAGE_SIZE,
        tabUrlContains,
        // A later page must come from the same search, never a stand-in
        allowOnlySearch: pageNo === 1,
        openUrl: await this.savedSearchUrl(tabUrlContains, request),
        reload,
      },
      sessionId,
    );

    if (!pageSize.ok) {
      const savedUrl =
        pageNo > 1 && tabUrlContains !== undefined
          ? await this.cache.get<string>(searchUrlKey(tabUrlContains))
          : undefined;

      throw new NaukriPageError(
        pageSize.error === 'NAUKRI_LOGGED_OUT'
          ? await this.loggedOutMessage(request)
          : savedUrl !== undefined
            ? `Page ${pageNo} belongs to a search that is not open now (${pageSize.error ?? 'PAGE_SIZE_NOT_SET'}). Its position is kept. Open ${savedUrl} with the computer tool, wait for the results, then call again with the same resumeQueryId.`
            : `Could not set ${NAUKRI_PAGE_SIZE} results per page (${pageSize.error ?? 'PAGE_SIZE_NOT_SET'}${pageSize.detail !== undefined ? `: ${pageSize.detail}` : ''}). Open the ${variant === 'resdex' ? 'Resdex search results (resdex.naukri.com/v3/search)' : "job's applies list on hiring.naukri.com"} in the computer browser, then retry. Never page at 40.`,
        pageSize.error,
      );
    }

    // Setting the size can give the search a new sid; the tab it was set on
    // names the group, which is right even with several searches open
    const searchGroup = /[?&]sidGroupId=([^&]+)/.exec(pageSize.url ?? '')?.[1];
    const openSearch =
      variant === 'resdex' ? searchGroup : hiringJobPath(pageSize.url ?? '');

    if (openSearch !== undefined && pageSize.url !== undefined) {
      await this.cache.set(
        searchUrlKey(openSearch),
        pageSize.url,
        SEARCH_GROUP_TTL_MS,
      );
    }

    return variant === 'resdex'
      ? this.fetchResdexPage(
          pageNo,
          searchGroup ?? tabUrlContains,
          sessionId,
          request,
        )
      : this.fetchHiringPage(pageNo, tabUrlContains, sessionId, request);
  }

  private async fetchResdexPage(
    pageNo: number,
    tabUrlContains: string | undefined,
    sessionId: string | undefined,
    request: SourcingPageRequest,
  ): Promise<SourcingPage> {
    const capture = await this.naukriSandboxBrowserService.captureResdexPage(
      {
        pageNo,
        size: NAUKRI_PAGE_SIZE,
        tabUrlContains,
        allowOnlySearch: pageNo === 1,
      },
      sessionId,
    );

    if (!capture.ok) {
      throw new NaukriPageError(
        capture.error === 'NAUKRI_LOGGED_OUT'
          ? await this.loggedOutMessage(request)
          : `Could not read Resdex page ${pageNo}: ${capture.error}${capture.detail !== undefined ? ` (${capture.detail})` : ''}`,
        capture.error,
      );
    }

    await this.archivePage('resdex-search', pageNo, request, capture.tuples, {
      sid: capture.sid,
      sidGroupId: capture.sidGroupId,
      totalResumes: capture.totalResumes ?? null,
    });

    const filter = tabFilterOf(request.query.url);

    if (filter !== undefined && capture.sidGroupId !== '') {
      await this.cache.set(
        searchGroupKey(filter),
        capture.sidGroupId,
        SEARCH_GROUP_TTL_MS,
      );
    }

    const drafts = await this.transform(
      capture.tuples,
      'resdex_naukri',
      request,
    );

    return {
      normalized: {
        entity: 'people',
        source: 'naukri',
        rows: drafts.map(naukriDraftToOutreachRow),
        signatureArgs: { variant: 'resdex', sidGroupId: capture.sidGroupId },
        label: `naukri resdex ${capture.sidGroupId || capture.sid}`,
      },
      providerTotal: capture.totalResumes ?? null,
      ...this.nextToken(
        pageNo,
        capture.tuples.length,
        capture.totalResumes,
        capture.sidGroupId,
      ),
      costUsd: 0,
      variant: 'resdex',
      stage: 'snapshot',
    };
  }

  private async fetchHiringPage(
    pageNo: number,
    tabUrlContains: string | undefined,
    sessionId: string | undefined,
    request: SourcingPageRequest,
  ): Promise<SourcingPage> {
    const download = await this.naukriSandboxBrowserService.downloadHiringPage(
      { pageNo, tabUrlContains },
      sessionId,
    );

    if (!download.ok) {
      throw new NaukriPageError(
        download.error === 'NAUKRI_LOGGED_OUT'
          ? await this.loggedOutMessage(request)
          : `Could not download the Excel for applies page ${pageNo}: ${download.error}${download.detail !== undefined ? ` (${download.detail})` : ''}`,
        download.error,
      );
    }

    await this.archivePage('hiring-applies', pageNo, request, download.rows, {
      url: download.url,
      totalResumes: download.totalResumes ?? null,
    });

    const firstRow = download.rows[0];

    if (
      firstRow !== undefined &&
      !('Name' in firstRow) &&
      !Object.keys(firstRow).some((header) => /e-?mail/i.test(header))
    ) {
      throw new SourcingQueryRefusedError(
        `The applies Excel has no Name or Email column (headers: ${Object.keys(firstRow).slice(0, 12).join(', ')}). Naukri may have changed the export; check the file in the computer browser.`,
      );
    }

    const drafts = await this.transform(
      download.rows,
      'hiring_naukri',
      request,
    );

    return {
      normalized: {
        entity: 'people',
        source: 'naukri',
        rows: drafts.map(naukriDraftToOutreachRow),
        signatureArgs: { variant: 'hiring', url: download.url },
        label: `naukri hiring ${download.url}`,
      },
      providerTotal: download.totalResumes,
      ...this.nextToken(
        pageNo,
        download.rows.length,
        download.totalResumes,
        hiringJobPath(download.url),
      ),
      costUsd: 0,
      variant: 'hiring',
      // Excel rows carry the applicant's full record and contacts
      stage: 'profile',
      // Applicants are free and carry phone and email: read the whole list
      readAll: true,
    };
  }

  private async fetchHiringFolderPage(
    folder: 'others',
    pageNo: number,
    tabUrlContains: string | undefined,
    sessionId: string | undefined,
    request: SourcingPageRequest,
  ): Promise<SourcingPage> {
    const capture = await this.naukriSandboxBrowserService.captureHiringInbox(
      { pageNo, folder, tabUrlContains },
      sessionId,
    );

    if (!capture.ok) {
      throw new NaukriPageError(
        capture.error === 'NAUKRI_LOGGED_OUT'
          ? await this.loggedOutMessage(request)
          : `Could not read the ${folder} folder, page ${pageNo}: ${capture.error}${capture.detail !== undefined ? ` (${capture.detail})` : ''}. Open the job's applies list on hiring.naukri.com in the computer browser, then retry.`,
        capture.error,
      );
    }

    await this.archivePage(
      `hiring-folder/${folder}`,
      pageNo,
      request,
      capture.rows,
      { url: capture.url, totalResumes: capture.totalResumes ?? null },
    );

    const drafts = await this.transform(capture.rows, 'hiring_naukri', request);

    return {
      normalized: {
        entity: 'people',
        source: 'naukri',
        rows: drafts.map(naukriDraftToOutreachRow),
        signatureArgs: { variant: 'hiring', url: capture.url, folder },
        label: `naukri hiring ${folder} ${capture.url}`,
      },
      providerTotal: capture.totalResumes,
      ...this.nextToken(
        pageNo,
        capture.rows.length,
        capture.totalResumes,
        hiringJobPath(capture.url),
      ),
      costUsd: 0,
      variant: 'hiring',
      // The list shows work history but no phone, email or CV
      stage: 'snapshot',
      readAll: true,
    };
  }

  // An expired session is logged back in from the stored credential; only an
  // MFA prompt is handed to the recruiter
  private async loggedOutMessage(
    request: SourcingPageRequest,
  ): Promise<string> {
    const relogin = await this.naukriSessionGuardService
      .relogin({
        workspaceId: request.context.workspaceId,
        workspaceMemberId: request.context.workspaceMemberId,
        threadId: request.context.threadId,
        naukriAccountId: request.query.naukriAccountId,
      })
      .catch((error: unknown) => ({
        outcome: 'FAILED' as const,
        message: error instanceof Error ? error.message : String(error),
      }));

    if (relogin.outcome === 'LOGGED_IN') {
      return 'The Naukri session had expired and was logged back in automatically with the stored login. Reopen the Resdex search or the applies list in the computer browser, then resume with resumeQueryId.';
    }

    if (relogin.outcome === 'MFA_REQUIRED') {
      return `The Naukri session has expired and Naukri asks for MFA. Send the recruiter this link to scan: ${relogin.scanUrl} — then check_naukri_mfa_login, reopen the search or applies list and resume with resumeQueryId.`;
    }

    return `The Naukri session has expired and the automatic login failed (${relogin.message}). ${LOGIN_HELP}`;
  }

  private nextToken(
    pageNo: number,
    rowsOnPage: number,
    total: number | null | undefined,
    search: string | undefined,
  ): { nextPageToken?: string | number } {
    const next = nextNaukriPage(pageNo, rowsOnPage, total);

    if (next === undefined) {
      return {};
    }

    return {
      nextPageToken:
        search === undefined || search === '' ? next : `${next}|${search}`,
    };
  }

  // Saved before conversion: a field the transformer drops can then be read
  // from the archive instead of searching Naukri again
  private async archivePage(
    endpoint: string,
    pageNo: number,
    request: SourcingPageRequest,
    rows: Record<string, unknown>[],
    meta: Record<string, unknown>,
  ): Promise<void> {
    // Looking for one person must not store everyone else on the page
    if (request.query.resdex?.countOnly === true) {
      return;
    }

    await this.rawFetchArchiveService?.archive({
      provider: 'naukri',
      endpoint,
      workspaceId: request.context.workspaceId,
      request: { projectId: request.context.projectId, query: request.query },
      response: rows,
      pageKey: pageNo,
      meta: { ...meta, rowCount: rows.length },
    });
  }

  private async transform(
    profiles: Record<string, unknown>[],
    dataSource: 'resdex_naukri' | 'hiring_naukri',
    request: SourcingPageRequest,
  ): Promise<PersonCandidateDraft[]> {
    if (profiles.length === 0) {
      return [];
    }

    const drafts =
      await this.dataSourceTransformerFactory.transformCandidatesBatch(
        profiles,
        dataSource,
        {
          projectId: request.context.projectId,
          jobName: 'Naukri',
          userId: request.context.workspaceMemberId ?? '',
          timestamp: new Date().toISOString(),
        },
        request.query.resdex?.countOnly !== true,
      );

    return drafts.filter((draft) => (draft.fullName ?? '').trim().length > 0);
  }
}
