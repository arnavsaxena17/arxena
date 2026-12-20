import { Injectable } from '@nestjs/common';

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
  SourcingQueryRefusedError,
  type SourcingSource,
  type SourcingSourcePage,
  type SourcingSourcePageRequest,
} from 'src/engine/core-modules/sourcing/sources/sourcing-source.type';
import { naukriDraftToOutreachRow } from 'src/engine/core-modules/tool/tools/save-naukri-profile-tool/naukri-draft-to-outreach-row.util';
import { NaukriSandboxBrowserService } from 'src/engine/core-modules/tool/tools/save-naukri-profile-tool/naukri-sandbox-browser.service';

export const NAUKRI_PAGE_SIZE = 160;

type NaukriVariant = 'resdex' | 'hiring';

// The extension opening pass profiles shares the sandbox browser with paging
const ENRICHING_WAIT_MS = 120_000;
const PAGING_LOCK_TTL_MS = 5 * 60_000;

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

// A pasted search URL picks its tab by sid; any other text is matched as is
const tabFilterOf = (url: string | undefined): string | undefined => {
  if (url === undefined || url.trim() === '') {
    return undefined;
  }

  const sid = /[?&]sid=([^&]+)/.exec(url)?.[1];

  return sid ?? url.trim();
};

// The recruiter's own Naukri session in the computer sandbox: Resdex reads the
// open search's listing response, Hiring downloads each applies page's Excel
// (the only place applicants' email and phone appear). 160 rows a page.
@Injectable()
export class NaukriSource implements SourcingSource {
  readonly key = 'naukri';

  constructor(
    private readonly naukriSandboxBrowserService: NaukriSandboxBrowserService,
    private readonly dataSourceTransformerFactory: DataSourceTransformerFactoryService,
    @InjectCacheStorage(CacheStorageNamespace.EngineOutreachCommand)
    private readonly cache: CacheStorageService,
  ) {}

  // Pause between pages like a recruiter paging by hand; a property so tests
  // can skip it
  waitBetweenPages = (): Promise<void> =>
    new Promise((resolve) => setTimeout(resolve, 1000 + Math.random() * 3000));

  async fetchPage(
    request: SourcingSourcePageRequest,
  ): Promise<SourcingSourcePage> {
    const variant: NaukriVariant =
      request.variant === 'hiring' ? 'hiring' : 'resdex';

    if (request.variant !== undefined && request.variant !== variant) {
      throw new SourcingQueryRefusedError(
        `Unknown naukri variant "${request.variant}". Use resdex or hiring.`,
      );
    }

    if (request.entity !== 'people') {
      throw new SourcingQueryRefusedError(
        'Naukri holds people only. Use another source for companies.',
      );
    }

    if (!this.naukriSandboxBrowserService.isEnabled()) {
      throw new SourcingQueryRefusedError(
        'Naukri needs the computer sandbox. Open Naukri with the computer tool and log in first.',
      );
    }

    const pageNo = Number(request.pageToken ?? 1);
    const sessionId = buildComputerSessionId({
      workspaceId: request.context.workspaceId,
      workspaceMemberId: request.context.workspaceMemberId,
      threadId: request.context.threadId,
    });
    const tabUrlContains = tabFilterOf(request.query.url);

    if (request.pageToken !== undefined) {
      await this.waitBetweenPages();
    }

    if (sessionId === undefined) {
      return this.fetchVariantPage(
        variant,
        pageNo,
        tabUrlContains,
        sessionId,
        request,
      );
    }

    await this.waitForEnrichment(sessionId);
    await this.cache.set(
      naukriSandboxPagingKey(sessionId),
      'paging',
      PAGING_LOCK_TTL_MS,
    );

    try {
      return await this.fetchVariantPage(
        variant,
        pageNo,
        tabUrlContains,
        sessionId,
        request,
      );
    } finally {
      await this.cache.del(naukriSandboxPagingKey(sessionId));
    }
  }

  // shortcut: polls the cache; a real lock would need Redis SET NX, worth it
  // only if two runs ever page one member's sandbox at once
  private async waitForEnrichment(sessionId: string): Promise<void> {
    const deadline = Date.now() + ENRICHING_WAIT_MS;

    while (
      Date.now() < deadline &&
      (await this.cache.get(naukriSandboxEnrichingKey(sessionId))) !== undefined
    ) {
      await new Promise((resolve) => setTimeout(resolve, 3000));
    }
  }

  private async fetchVariantPage(
    variant: NaukriVariant,
    pageNo: number,
    tabUrlContains: string | undefined,
    sessionId: string | undefined,
    request: SourcingSourcePageRequest,
  ): Promise<SourcingSourcePage> {
    // Checked every page: a relogin or a new tab resets the size to 40, and
    // paging at 40 would skip rows under the 160-row page numbers
    const pageSize = await this.naukriSandboxBrowserService.setPageSize(
      { portal: variant, size: NAUKRI_PAGE_SIZE, tabUrlContains },
      sessionId,
    );

    if (!pageSize.ok) {
      throw new SourcingQueryRefusedError(
        pageSize.error === 'NAUKRI_LOGGED_OUT'
          ? `The Naukri session has expired. ${LOGIN_HELP}`
          : `Could not set ${NAUKRI_PAGE_SIZE} results per page (${pageSize.error ?? 'PAGE_SIZE_NOT_SET'}${pageSize.detail !== undefined ? `: ${pageSize.detail}` : ''}). Open the ${variant === 'resdex' ? 'Resdex search results (resdex.naukri.com/v3/search)' : "job's applies list on hiring.naukri.com"} in the computer browser, then retry. Never page at 40.`,
      );
    }

    return variant === 'resdex'
      ? this.fetchResdexPage(pageNo, tabUrlContains, sessionId, request)
      : this.fetchHiringPage(pageNo, tabUrlContains, sessionId, request);
  }

  private async fetchResdexPage(
    pageNo: number,
    tabUrlContains: string | undefined,
    sessionId: string | undefined,
    request: SourcingSourcePageRequest,
  ): Promise<SourcingSourcePage> {
    const capture = await this.naukriSandboxBrowserService.captureResdexPage(
      { pageNo, size: NAUKRI_PAGE_SIZE, tabUrlContains },
      sessionId,
    );

    if (!capture.ok) {
      throw new SourcingQueryRefusedError(
        capture.error === 'NAUKRI_LOGGED_OUT'
          ? `The Naukri session has expired. ${LOGIN_HELP}`
          : `Could not read Resdex page ${pageNo}: ${capture.error}${capture.detail !== undefined ? ` (${capture.detail})` : ''}`,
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
      ...this.nextToken(pageNo, capture.tuples.length, capture.totalResumes),
      costUsd: 0,
      variant: 'resdex',
      stage: 'snapshot',
    };
  }

  private async fetchHiringPage(
    pageNo: number,
    tabUrlContains: string | undefined,
    sessionId: string | undefined,
    request: SourcingSourcePageRequest,
  ): Promise<SourcingSourcePage> {
    const download = await this.naukriSandboxBrowserService.downloadHiringPage(
      { pageNo, tabUrlContains },
      sessionId,
    );

    if (!download.ok) {
      throw new SourcingQueryRefusedError(
        download.error === 'NAUKRI_LOGGED_OUT'
          ? `The Naukri session has expired. ${LOGIN_HELP}`
          : `Could not download the Excel for applies page ${pageNo}: ${download.error}${download.detail !== undefined ? ` (${download.detail})` : ''}`,
      );
    }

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
      ...this.nextToken(pageNo, download.rows.length, download.totalResumes),
      costUsd: 0,
      variant: 'hiring',
      // Excel rows carry the applicant's full record and contacts
      stage: 'profile',
    };
  }

  private nextToken(
    pageNo: number,
    rowsOnPage: number,
    total: number | null | undefined,
  ): { nextPageToken?: number } {
    const next = nextNaukriPage(pageNo, rowsOnPage, total);

    return next === undefined ? {} : { nextPageToken: next };
  }

  private async transform(
    profiles: Record<string, unknown>[],
    dataSource: 'resdex_naukri' | 'hiring_naukri',
    request: SourcingSourcePageRequest,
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
      );

    return drafts.filter((draft) => (draft.fullName ?? '').trim().length > 0);
  }
}
