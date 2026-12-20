import { Injectable, Optional } from '@nestjs/common';

import { PersonCandidateDraft } from 'twenty-shared';
import { isDefined } from 'twenty-shared/utils';
import { z } from 'zod';

import { DataSourceTransformerFactoryService } from 'src/engine/core-modules/candidate-data-sources/services/data-source-transformer-factory.service';
import { buildComputerSessionId } from 'src/engine/core-modules/computer/utils/build-computer-session-id.util';
import { buildFitmentKeys } from 'src/engine/core-modules/judge/fitment-keys.util';
import {
  SourcingJudgeService,
  type SourcingJudgement,
} from 'src/engine/core-modules/judge/sourcing-judge.service';
import { SourcingLedgerService } from 'src/engine/core-modules/outreach-command/services/sourcing-ledger.service';
import { personIdentityKey } from 'src/engine/core-modules/outreach-command/utils/person-identity.util';
import {
  latestBriefForThread,
  type SourcingLedgerEvent,
} from 'src/engine/core-modules/outreach-command/utils/sourcing-ledger.util';
import { resolveSourcingSpec } from 'src/engine/core-modules/outreach-command/utils/sourcing-spec.util';
import { WriteSearchRowsToProjectTabService } from 'src/engine/core-modules/tool/tools/outreach-tab-tool/write-search-rows-to-project-tab.service';
import { NaukriSandboxBrowserService } from 'src/engine/core-modules/tool/tools/save-naukri-profile-tool/naukri-sandbox-browser.service';
import { type ToolExecutionContext } from 'src/engine/core-modules/tool/types/tool-execution-context.type';
import { type ToolInput } from 'src/engine/core-modules/tool/types/tool-input.type';
import { type ToolOutput } from 'src/engine/core-modules/tool/types/tool-output.type';
import { type Tool } from 'src/engine/core-modules/tool/types/tool.type';

const NAUKRI_DATA_SOURCES = [
  'hiring_naukri',
  'resdex_naukri',
  'rms_naukri',
  'profile_data_naukri',
] as const;

export const SaveNaukriProfileInputZodSchema = z.object({
  projectId: z
    .string()
    .optional()
    .describe(
      'Project whose People tab receives the profiles; defaults to the project open',
    ),
  dataSource: z
    .enum(NAUKRI_DATA_SOURCES)
    .describe(
      'Which Naukri portal the payload came from: hiring_naukri (hiring.naukri.com applies), resdex_naukri (resdex.naukri.com search/folder), rms_naukri (rms.naukri.com), profile_data_naukri (single profile page)',
    ),
  profiles: z
    .array(z.record(z.string(), z.unknown()))
    .min(1)
    .max(200)
    .optional()
    .describe(
      'Raw profile objects exactly as the Naukri API returned them (for resdex_naukri: the listing response `tuples`, unchanged). Omit when using fromOpenSearch. Fields read off the rendered page are not accepted.',
    ),
  fromOpenSearch: z
    .object({
      pages: z
        .union([z.literal('all'), z.number().int().min(1).max(25)])
        .optional()
        .describe(
          'How many result pages to read, at 160 per page. Default 1. "all" reads until the search is exhausted (up to 25 pages per call; the result gives nextPage to continue).',
        ),
      startPage: z
        .number()
        .int()
        .min(1)
        .optional()
        .describe('First page to read. Default 1; pass nextPage to resume.'),
      maxProfiles: z
        .number()
        .int()
        .min(1)
        .optional()
        .describe('Stop after this many profiles.'),
      tabUrlContains: z
        .string()
        .optional()
        .describe(
          'Pick the Resdex tab whose URL contains this (for example its sid) when several are open. Default: the most recently used search tab.',
        ),
    })
    .optional()
    .describe(
      'resdex_naukri only. Read the Resdex search open in the computer browser directly: sets 160 results per page, loads each page and saves its raw listing rows. Use this instead of passing profiles.',
    ),
  jobName: z
    .string()
    .optional()
    .describe('Project name stored on the draft; defaults to "Naukri"'),
});

const compactOtherFields = (
  draft: PersonCandidateDraft,
): Record<string, unknown> => {
  const entries: Array<[string, unknown]> = [
    ['dataSource', draft.dataSource],
    ['uniqueStringKey', draft.uniqueStringKey],
    ['phoneNumber', draft.phoneNumber],
    ['profileUrl', draft.profileUrl],
    ['hiringNaukriUrl', draft.hiringNaukriUrl?.primaryLinkUrl],
    ['resumeDownloadUrl', draft.resumeDownloadUrl],
    ['resumeHeadline', draft.resumeHeadline],
    ['keySkills', draft.keySkills],
    ['skills', draft.skills],
    ['experience', draft.experience],
    ['education', draft.education],
    ['inferredYearsExperience', draft.inferredYearsExperience],
    ['inferredSalary', draft.inferredSalary],
    ['noticePeriod', draft.noticePeriod],
    ['preferredLocations', draft.preferredLocations],
    ['industry', draft.industry],
    ['locationName', draft.locationName],
  ];

  return Object.fromEntries(
    entries.filter(
      ([, value]) =>
        value !== null &&
        value !== undefined &&
        value !== '' &&
        !(Array.isArray(value) && value.length === 0),
    ),
  );
};

const draftToTabPerson = (draft: PersonCandidateDraft) => ({
  name: draft.fullName.trim(),
  title: draft.jobTitle ?? '',
  headline: draft.resumeHeadline ?? draft.profileTitle ?? '',
  companyName: draft.jobCompanyName ?? '',
  linkedinUrl: draft.linkedinUrl ?? '',
  email: draft.emailAddress ?? '',
  otherFields: compactOtherFields(draft),
});

// The evidence a Naukri draft carries, for the judge to read at the profile
// stage (a full profile page or an Excel row) or the snapshot stage (a Resdex
// listing row).
const draftEvidence = (draft: PersonCandidateDraft): string =>
  [
    draft.resumeHeadline,
    draft.profileTitle,
    draft.keySkills,
    draft.skills,
    draft.industry,
    draft.locationName,
    draft.inferredYearsExperience !== null &&
    draft.inferredYearsExperience !== undefined
      ? `${draft.inferredYearsExperience} yrs`
      : '',
    ...(draft.experience ?? [])
      .slice(0, 4)
      .map((entry) =>
        [entry.title?.name, entry.company?.name]
          .filter((part) => typeof part === 'string' && part !== '')
          .join(' @ '),
      ),
    ...(draft.education ?? [])
      .slice(0, 2)
      .map((entry) =>
        [entry.degrees, entry.institute?.name]
          .filter((part) => typeof part === 'string' && part !== '')
          .join(' @ '),
      ),
  ]
    .filter((part) => typeof part === 'string' && part.trim() !== '')
    .join('; ')
    .slice(0, 1500);

const stampJudgement = (
  draft: PersonCandidateDraft,
  judgement: SourcingJudgement,
  stage: 'snapshot' | 'profile',
): Record<string, unknown> => ({
  ...compactOtherFields(draft),
  ...buildFitmentKeys({ result: judgement, stage, reason: judgement.reason }),
});

// The key the tab row is written under, so a verdict lands on the same row
const draftKey = (draft: PersonCandidateDraft): string =>
  personIdentityKey({
    name: draft.fullName,
    companyName: draft.jobCompanyName ?? '',
    linkedinUrl: draft.linkedinUrl ?? '',
    email: draft.emailAddress ?? '',
  });

type SaveNaukriProfileInput = z.infer<typeof SaveNaukriProfileInputZodSchema>;

type NaukriDataSource = (typeof NAUKRI_DATA_SOURCES)[number];

type JudgeContext = {
  brief: ReturnType<typeof latestBriefForThread>;
  spec: ReturnType<typeof resolveSourcingSpec> | undefined;
};

type BatchSaved = {
  ok: true;
  received: number;
  transformed: number;
  skipped: number;
  newRows: number;
  alreadyOnTab: number;
  writtenRowIds: string[];
  judged?: { pass: number; unknown: number; fail: number };
  qualifiedNew?: number;
  judgeSkipped?: string;
  sample: Array<{
    name: string;
    title: string | null | undefined;
    companyName: string | null | undefined;
  }>;
};

type BatchFailed = { ok: false; message: string; error: string };

// Resdex and Hiring default to 40 per page; 160 is the most either allows and
// reaches the whole pool in a quarter of the page turns.
export const NAUKRI_RESULTS_PER_PAGE = 160;

const MAX_PAGES_PER_CALL = 25;
// Below the subagent's 10-minute cap, so a long read returns nextPage instead
// of being cut off mid-page
const OPEN_SEARCH_TIME_BUDGET_MS = 8 * 60 * 1000;

const RESDEX_SHAPE_HINT =
  'resdex_naukri expects the listing response `tuples` unchanged (keys such as jsUserName, uniqueId, employment.current, ctcInfo, experience). Fields read off the rendered page are not accepted: call save_naukri_profile with fromOpenSearch instead.';

const resdexRowKey = (row: Record<string, unknown>): string | undefined => {
  const key = row.uniqueId ?? row.dynamicEncryptedUniqueId ?? row.jsResId;

  return typeof key === 'string' || typeof key === 'number'
    ? String(key)
    : undefined;
};

const addCounts = (
  total: { pass: number; unknown: number; fail: number } | undefined,
  next: { pass: number; unknown: number; fail: number } | undefined,
) =>
  isDefined(next)
    ? {
        pass: (total?.pass ?? 0) + next.pass,
        unknown: (total?.unknown ?? 0) + next.unknown,
        fail: (total?.fail ?? 0) + next.fail,
      }
    : total;

@Injectable()
export class SaveNaukriProfileTool implements Tool {
  description = `Save Naukri profiles to the project's People tab, judged against the sourcing brief. For a Resdex search open in the computer browser, call it with dataSource "resdex_naukri" and fromOpenSearch (for example { pages: 1 } or { pages: "all" }): the tool sets 160 results per page itself, loads each page, saves the raw listing rows and judges them at the snapshot stage — do not scrape the page or pass rows by hand. For other portals (hiring_naukri Excel rows, rms_naukri, profile_data_naukri full profiles) pass the raw objects as profiles. Runs the existing Naukri transformer, dedupes against the tab and returns counts (newRows, alreadyOnTab, skipped, judged, qualifiedNew, and for fromOpenSearch pagesFetched / nextPage / totalResumes) plus a sample — never the tab total. Do not call upload_profiles_to_crm, post_candidates or create_candidate for Naukri rows; when the user wants them in the CRM, save_people_to_crm moves the tab rows there with their Naukri source.`;

  inputSchema = SaveNaukriProfileInputZodSchema;

  // Pause between result pages, like a recruiter paging by hand, to stay under
  // Naukri's rate limits. A property so tests can skip the wait.
  waitBetweenPages = (): Promise<void> =>
    new Promise((resolve) => setTimeout(resolve, 1000 + Math.random() * 3000));

  constructor(
    private readonly dataSourceTransformerFactory: DataSourceTransformerFactoryService,
    private readonly writeSearchRowsToProjectTabService: WriteSearchRowsToProjectTabService,
    @Optional()
    private readonly sourcingJudgeService?: SourcingJudgeService,
    @Optional()
    private readonly sourcingLedgerService?: SourcingLedgerService,
    @Optional()
    private readonly naukriSandboxBrowserService?: NaukriSandboxBrowserService,
  ) {}

  async execute(
    parameters: ToolInput,
    context: ToolExecutionContext,
  ): Promise<ToolOutput> {
    const parsed = SaveNaukriProfileInputZodSchema.safeParse(parameters);

    if (!parsed.success) {
      return {
        success: false,
        message: 'Invalid save_naukri_profile input',
        error: parsed.error.message,
      };
    }

    const projectId =
      parsed.data.projectId?.trim() || context.projectId?.trim() || '';

    if (projectId === '') {
      return {
        success: false,
        message: 'projectId is required',
        error:
          'Pass the project id whose People tab should receive the profiles (find_many_projects returns it), then retry.',
      };
    }

    const hasProfiles = isDefined(parsed.data.profiles);
    const hasOpenSearch = isDefined(parsed.data.fromOpenSearch);

    if (hasProfiles === hasOpenSearch) {
      return {
        success: false,
        message: 'Pass either profiles or fromOpenSearch',
        error:
          'Use fromOpenSearch to read the Resdex search open in the computer browser, or profiles for raw rows you already hold — exactly one of them.',
      };
    }

    const judgeContext = await this.loadJudgeContext(context, projectId);

    if (hasOpenSearch) {
      return this.saveOpenResdexSearch(
        parsed.data,
        projectId,
        context,
        judgeContext,
      );
    }

    const profiles = parsed.data.profiles ?? [];
    const batch = await this.saveBatch({
      profiles,
      dataSource: parsed.data.dataSource,
      projectId,
      jobName: parsed.data.jobName,
      context,
      judgeContext,
      query: `naukri ${parsed.data.dataSource}`,
    });

    if (!batch.ok) {
      return { success: false, message: batch.message, error: batch.error };
    }

    // A batch of exactly 40 is the portals' default page size: the agent paged
    // at 40 instead of 160
    const pagedAtDefaultSize =
      (parsed.data.dataSource === 'resdex_naukri' ||
        parsed.data.dataSource === 'hiring_naukri') &&
      profiles.length === 40;

    return {
      success: true,
      message: `Saved ${batch.newRows} new Naukri profile(s) to the People tab (${batch.alreadyOnTab} already there, ${batch.skipped} skipped).`,
      result: {
        projectId,
        dataSource: parsed.data.dataSource,
        received: batch.received,
        transformed: batch.transformed,
        skipped: batch.skipped,
        newRows: batch.newRows,
        alreadyOnTab: batch.alreadyOnTab,
        writtenRowIds: batch.writtenRowIds,
        ...(isDefined(batch.judged) && {
          judged: batch.judged,
          qualifiedNew: batch.qualifiedNew,
        }),
        ...(isDefined(batch.judgeSkipped) && {
          judgeSkipped: batch.judgeSkipped,
        }),
        ...(pagedAtDefaultSize && {
          warning: `This batch has exactly 40 rows, the default page size. Set ${NAUKRI_RESULTS_PER_PAGE} results per page before reading the next page${parsed.data.dataSource === 'resdex_naukri' ? ' — or use fromOpenSearch, which does it for you' : ''}.`,
        }),
        sample: batch.sample,
      },
    };
  }

  private async saveOpenResdexSearch(
    input: SaveNaukriProfileInput,
    projectId: string,
    context: ToolExecutionContext,
    judgeContext: JudgeContext,
  ): Promise<ToolOutput> {
    if (input.dataSource !== 'resdex_naukri') {
      return {
        success: false,
        message: 'fromOpenSearch reads Resdex searches only',
        error:
          'Use dataSource "resdex_naukri" with fromOpenSearch. For Hiring Naukri, download the Excel for each page and pass its rows as profiles.',
      };
    }

    const browser = this.naukriSandboxBrowserService;

    if (!isDefined(browser) || !browser.isEnabled()) {
      return {
        success: false,
        message: 'The computer browser is not available',
        error:
          'fromOpenSearch needs the computer sandbox. Open the Resdex search with the computer tool first.',
      };
    }

    const openSearch = input.fromOpenSearch ?? {};
    const sessionId = buildComputerSessionId(context);
    const tabUrlContains = openSearch.tabUrlContains;

    const pageSize = await browser.setPageSize(
      { portal: 'resdex', size: NAUKRI_RESULTS_PER_PAGE, tabUrlContains },
      sessionId,
    );

    if (!pageSize.ok && pageSize.error === 'NAUKRI_LOGGED_OUT') {
      return {
        success: false,
        message: 'The Naukri session has expired',
        error:
          'NAUKRI_LOGGED_OUT: the Resdex tab redirected to the recruiter login. Log in again (Naukri login, MFA QR, in the computer skill), reopen the search, then retry this call.',
      };
    }

    if (!pageSize.ok) {
      return {
        success: false,
        message: `Could not set ${NAUKRI_RESULTS_PER_PAGE} results per page on Resdex`,
        error: `${pageSize.error ?? 'PAGE_SIZE_NOT_SET'}${isDefined(pageSize.detail) ? `: ${pageSize.detail}` : ''}${isDefined(pageSize.steps) ? ` (${pageSize.steps.join(', ')})` : ''}. Check that a Resdex search results page is open (resdex.naukri.com/v3/search) in the computer browser, then retry. Do not page through at 40.`,
      };
    }

    const startPage = openSearch.startPage ?? 1;
    const maxPages =
      openSearch.pages === 'all'
        ? MAX_PAGES_PER_CALL
        : Math.min(openSearch.pages ?? 1, MAX_PAGES_PER_CALL);
    const maxProfiles = openSearch.maxProfiles;
    const deadline = Date.now() + OPEN_SEARCH_TIME_BUDGET_MS;

    const seenRowKeys = new Set<string>();
    let totalResumes = pageSize.listing?.totalResumes ?? undefined;
    let sidGroupId: string | undefined;
    let sid: string | undefined;
    let otherTabs: string[] = pageSize.otherTabs ?? [];
    let pagesFetched = 0;
    let received = 0;
    let transformed = 0;
    let skipped = 0;
    let newRows = 0;
    let alreadyOnTab = 0;
    let qualifiedNew = 0;
    let judged: BatchSaved['judged'];
    let judgeSkipped: string | undefined;
    let stopReason: string | undefined;
    let page = startPage;
    let exhausted = false;
    const sample: BatchSaved['sample'] = [];

    for (; pagesFetched < maxPages; page += 1) {
      if (pagesFetched > 0) {
        if (Date.now() > deadline) {
          stopReason = 'time budget reached';
          break;
        }

        await this.waitBetweenPages();
      }

      const capture = await browser.captureResdexPage(
        { pageNo: page, size: NAUKRI_RESULTS_PER_PAGE, tabUrlContains },
        sessionId,
      );

      if (!capture.ok) {
        if (pagesFetched === 0) {
          return {
            success: false,
            message: `Could not read Resdex page ${page}`,
            error: `${capture.error}${isDefined(capture.detail) ? `: ${capture.detail}` : ''}`,
          };
        }

        stopReason = `page ${page} failed: ${capture.error}`;
        break;
      }

      // The search's identity across tabs and pages is its sidGroupId; the sid
      // differs per tab for the same search
      if (
        isDefined(sidGroupId) &&
        capture.sidGroupId !== '' &&
        capture.sidGroupId !== sidGroupId
      ) {
        stopReason = 'the open search changed while paging';
        break;
      }

      sidGroupId = sidGroupId ?? (capture.sidGroupId || undefined);
      sid = sid ?? (capture.sid || undefined);
      totalResumes = capture.totalResumes ?? totalResumes;
      otherTabs = capture.otherTabs;

      if (capture.tuples.length === 0) {
        exhausted = true;
        break;
      }

      const remaining = isDefined(maxProfiles)
        ? maxProfiles - received
        : undefined;
      const fresh = capture.tuples
        .filter((row) => {
          const key = resdexRowKey(row);

          if (!isDefined(key)) {
            return true;
          }

          if (seenRowKeys.has(key)) {
            return false;
          }

          seenRowKeys.add(key);

          return true;
        })
        .slice(0, remaining);

      pagesFetched += 1;

      if (fresh.length > 0) {
        const batch = await this.saveBatch({
          profiles: fresh,
          dataSource: 'resdex_naukri',
          projectId,
          jobName: input.jobName,
          context,
          judgeContext,
          query: `naukri resdex_naukri page ${page} @${NAUKRI_RESULTS_PER_PAGE}`,
        });

        if (!batch.ok) {
          stopReason = `page ${page}: ${batch.error}`;
          break;
        }

        received += batch.received;
        transformed += batch.transformed;
        skipped += batch.skipped;
        newRows += batch.newRows;
        alreadyOnTab += batch.alreadyOnTab;
        qualifiedNew += batch.qualifiedNew ?? 0;
        judged = addCounts(judged, batch.judged);
        judgeSkipped = judgeSkipped ?? batch.judgeSkipped;
        sample.push(...batch.sample.slice(0, 10 - sample.length));
      }

      if (
        isDefined(totalResumes) &&
        page * NAUKRI_RESULTS_PER_PAGE >= totalResumes
      ) {
        exhausted = true;
        break;
      }

      if (isDefined(maxProfiles) && received >= maxProfiles) {
        stopReason = 'maxProfiles reached';
        break;
      }
    }

    const lastPageRead = startPage + pagesFetched - 1;
    const nextPage = exhausted ? null : lastPageRead + 1;

    if (pagesFetched === 0) {
      return {
        success: false,
        message: 'No Resdex rows were read',
        error:
          stopReason ??
          'The Resdex search returned no rows. Check the search on the open tab.',
      };
    }

    return {
      success: true,
      message: `Read ${pagesFetched} Resdex page(s) at ${NAUKRI_RESULTS_PER_PAGE} per page and saved ${newRows} new profile(s) to the People tab (${alreadyOnTab} already there, ${skipped} skipped)${isDefined(nextPage) ? `; continue from page ${nextPage}` : '; the search is exhausted'}.`,
      result: {
        projectId,
        dataSource: 'resdex_naukri',
        pageSize: {
          before: pageSize.before ?? null,
          after: pageSize.after ?? null,
          method: pageSize.method ?? null,
        },
        sid: sid ?? null,
        sidGroupId: sidGroupId ?? null,
        totalResumes: totalResumes ?? null,
        pagesFetched,
        firstPage: startPage,
        nextPage,
        ...(isDefined(stopReason) && { stopReason }),
        received,
        transformed,
        skipped,
        newRows,
        alreadyOnTab,
        ...(isDefined(judged) && { judged, qualifiedNew }),
        ...(isDefined(judgeSkipped) && { judgeSkipped }),
        ...(otherTabs.length > 0 && {
          otherResdexTabs: otherTabs.length,
          note: 'More than one Resdex tab is open; the most recently used search tab was read. Pass tabUrlContains (for example its sid) to pick another.',
        }),
        sample,
      },
    };
  }

  private async loadJudgeContext(
    context: ToolExecutionContext,
    projectId: string,
  ): Promise<JudgeContext> {
    const events = isDefined(this.sourcingLedgerService)
      ? await this.sourcingLedgerService.read(context.workspaceId, projectId)
      : [];
    const brief = latestBriefForThread(events, context.threadId);

    return {
      brief,
      spec: isDefined(brief) ? resolveSourcingSpec(brief) : undefined,
    };
  }

  private async saveBatch({
    profiles,
    dataSource,
    projectId,
    jobName,
    context,
    judgeContext,
    query,
  }: {
    profiles: Record<string, unknown>[];
    dataSource: NaukriDataSource;
    projectId: string;
    jobName: string | undefined;
    context: ToolExecutionContext;
    judgeContext: JudgeContext;
    query: string;
  }): Promise<BatchSaved | BatchFailed> {
    const drafts =
      await this.dataSourceTransformerFactory.transformCandidatesBatch(
        profiles,
        dataSource,
        {
          projectId,
          jobName: jobName ?? 'Naukri',
          userId: context.workspaceMemberId ?? '',
          timestamp: new Date().toISOString(),
        },
      );

    const named = drafts.filter(
      (draft) => (draft.fullName ?? '').trim().length > 0,
    );
    const skipped = profiles.length - named.length;

    if (named.length === 0) {
      return {
        ok: false,
        message: 'No Naukri profiles could be transformed',
        error: `None of the ${profiles.length} profile(s) matched the ${dataSource} shape. Check dataSource and that each profile has a name.${dataSource === 'resdex_naukri' ? ` ${RESDEX_SHAPE_HINT}` : ''}`,
      };
    }

    const stage =
      dataSource === 'resdex_naukri' || dataSource === 'rms_naukri'
        ? 'snapshot'
        : 'profile';
    const judgements = await this.judgeDrafts(
      named,
      judgeContext.spec,
      stage,
      judgeContext.brief,
    );
    const judgeSkipped = !isDefined(this.sourcingJudgeService)
      ? 'judge unavailable'
      : !isDefined(judgeContext.spec)
        ? 'no sourcing brief for this thread — call get_sourcing_ledger with a brief (role, location, experience, must-haves), then re-score the tab'
        : undefined;

    const write = await this.writeSearchRowsToProjectTabService.writePeople({
      projectId,
      people: named.map((draft) => {
        const judgement = judgements.get(draftKey(draft));

        return {
          ...draftToTabPerson(draft),
          ...(isDefined(judgement) && {
            otherFields: stampJudgement(draft, judgement, stage),
          }),
        };
      }),
      context,
    });

    if (write.error !== undefined) {
      return {
        ok: false,
        message: 'Failed to write Naukri profiles to the People tab',
        error: write.error,
      };
    }

    const judged = countJudgements(judgements);
    const qualifiedNew = named.filter(
      (draft) =>
        write.createdRowIds.includes(draftKey(draft)) &&
        judgements.get(draftKey(draft))?.outcome === 'pass',
    ).length;

    await this.sourcingLedgerService?.append(context.workspaceId, projectId, {
      kind: 'search',
      at: new Date().toISOString(),
      source: dataSource,
      entity: 'people',
      query,
      fetched: profiles.length,
      duplicates: skipped,
      newUnique: write.newRows,
      alreadyKnown: write.alreadyOnTab,
      spentUsd: 0,
      tool: 'save_naukri_profile',
      ...(judgements.size > 0 && { judged, qualifiedNew }),
      ...(context.threadId !== undefined && { threadId: context.threadId }),
    } satisfies SourcingLedgerEvent);

    return {
      ok: true,
      received: profiles.length,
      transformed: named.length,
      skipped,
      newRows: write.newRows,
      alreadyOnTab: write.alreadyOnTab,
      writtenRowIds: write.writtenRowIds,
      ...(judgements.size > 0 && { judged, qualifiedNew }),
      ...(judgements.size === 0 && isDefined(judgeSkipped) && { judgeSkipped }),
      sample: named.slice(0, 10).map((draft) => ({
        name: draft.fullName,
        title: draft.jobTitle,
        companyName: draft.jobCompanyName,
      })),
    };
  }

  private async judgeDrafts(
    drafts: PersonCandidateDraft[],
    spec: ReturnType<typeof resolveSourcingSpec> | undefined,
    stage: 'snapshot' | 'profile',
    brief: ReturnType<typeof latestBriefForThread>,
  ): Promise<Map<string, SourcingJudgement>> {
    if (!isDefined(this.sourcingJudgeService) || !isDefined(spec)) {
      return new Map();
    }

    return this.sourcingJudgeService.judge({
      entity: 'people',
      spec,
      stage,
      ...(brief?.briefText !== undefined && { request: brief.briefText }),
      subjects: drafts.map((draft) => ({
        id: draftKey(draft),
        name: draft.fullName,
        title: draft.jobTitle ?? '',
        company: draft.jobCompanyName ?? '',
        location: draft.locationName ?? '',
        ...(draft.industry !== null && draft.industry !== undefined
          ? { industry: draft.industry }
          : {}),
        evidence: draftEvidence(draft),
      })),
    });
  }
}

const countJudgements = (
  judgements: Map<string, SourcingJudgement>,
): { pass: number; unknown: number; fail: number } => {
  const counts = { pass: 0, unknown: 0, fail: 0 };

  for (const judgement of judgements.values()) {
    counts[judgement.outcome] += 1;
  }

  return counts;
};
