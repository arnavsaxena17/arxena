import { Injectable, Logger, Optional } from '@nestjs/common';

import { isNonEmptyString } from '@sniptt/guards';
import { v4 } from 'uuid';
import { isDefined } from 'twenty-shared/utils';

import { fingerprintCriteria } from 'src/engine/core-modules/judge/criteria-fingerprint.util';
import { buildFitmentKeys } from 'src/engine/core-modules/judge/fitment-keys.util';
import {
  SourcingJudgeService,
  buildSnapshotCriteriaFromSpec,
  type SourcingJudgement,
} from 'src/engine/core-modules/judge/sourcing-judge.service';
import { type JudgementOutcome } from 'src/engine/core-modules/judge/judge.service';
import { getFitmentThreshold } from 'src/engine/core-modules/judge/fitment-threshold.util';
import { ProjectFitmentRubricService } from 'src/engine/core-modules/recruiter-agent/services/project-fitment-rubric.service';
import {
  type OutreachEntity,
  type OutreachRow,
} from 'src/engine/core-modules/outreach-command/rows/outreach-rows.types';
import {
  buildEmptyTabShape,
  isOutreachTabSourceTool,
  normalizeToolOutputToTabRows,
  type NormalizedToolOutput,
} from 'src/engine/core-modules/outreach-command/rows/utils/outreach-rows-normalizers.util';
import { OutreachTabDedupeService } from 'src/engine/core-modules/outreach-command/services/outreach-tab-dedupe.service';
import { OutreachPeopleCacheService } from 'src/engine/core-modules/outreach-command/services/outreach-people-cache.service';
import { ProjectSourcingMandateService } from 'src/engine/core-modules/outreach-command/services/project-sourcing-mandate.service';
import { SourcingBudgetService } from 'src/engine/core-modules/outreach-command/services/sourcing-budget.service';
import { SourcingLedgerService } from 'src/engine/core-modules/outreach-command/services/sourcing-ledger.service';
import {
  latestBriefForThread,
  type SourcingLedgerEvent,
} from 'src/engine/core-modules/outreach-command/utils/sourcing-ledger.util';
import {
  resolveJudgeRequest,
  resolveSourcingSpec,
  type SourcingSpec,
} from 'src/engine/core-modules/outreach-command/utils/sourcing-spec.util';
import { SOURCING_MAX_PAGES_WITHOUT_PASS } from 'src/engine/core-modules/sourcing/constants/sourcing-advice.const';
import {
  SOURCING_SEARCH_TOOLS,
  searchToolMatches,
} from 'src/engine/core-modules/sourcing/constants/sourcing-search-tools.const';
import {
  SOURCING_COST_PER_RECORD_USD,
  SOURCING_MAX_ROWS_PER_QUERY,
  SOURCING_PAID_SOURCE_KEYS,
} from 'src/engine/core-modules/sourcing/constants/sourcing-paid-source-keys.const';
import { InjectMessageQueue } from 'src/engine/core-modules/message-queue/decorators/message-queue.decorator';
import { MessageQueue } from 'src/engine/core-modules/message-queue/message-queue.constants';
import { MessageQueueService } from 'src/engine/core-modules/message-queue/services/message-queue.service';
import {
  SOURCING_ENRICH_PASSES_JOB_NAME,
  type SourcingEnrichPassesJobData,
} from 'src/engine/core-modules/sourcing/enrich/sourcing-enrich-passes.constants';
import {
  SourcingQueryRefusedError,
  type SourcingPage,
  type SourcingPageReader,
  type SourcingQuery,
} from 'src/engine/core-modules/sourcing/sources/sourcing-page.type';
import {
  buildSourcingAdvice,
  computeSourcingPrecision,
} from 'src/engine/core-modules/sourcing/utils/build-sourcing-advice.util';
import { fingerprintQuery } from 'src/engine/core-modules/sourcing/utils/query-fingerprint.util';
import {
  decodeSourcingCursor,
  encodeSourcingCursor,
} from 'src/engine/core-modules/sourcing/utils/sourcing-cursor.util';
import {
  isShuttingDown,
  watchForShutdown,
} from 'src/engine/core-modules/sourcing/utils/worker-shutdown.util';
import { matchRowsToTab } from 'src/engine/core-modules/sourcing/utils/match-rows-to-tab.util';
import { readCurrentVerdicts } from 'src/engine/core-modules/sourcing/utils/read-current-verdicts.util';
import { sourceRefusalForKey } from 'src/engine/core-modules/tool-provider/utils/sourcing-source-guard.util';
import { WriteSearchRowsToProjectTabService } from 'src/engine/core-modules/tool/tools/outreach-tab-tool/write-search-rows-to-project-tab.service';

export type SourcingSearchContext = {
  workspaceId: string;
  projectId?: string;
  threadId?: string;
  // Whose sandbox browser enriches the passes (Naukri)
  workspaceMemberId?: string;
  userId?: string;
};

export type RunSourcingQueryInput = {
  // The tool's name, for refusals and the budget message
  toolName: string;
  // How the calling tool reads one page of its database
  reader: SourcingPageReader;
  // Needed only when the reader does not fix it
  entity?: OutreachEntity;
  query?: SourcingQuery;
  // From the previous call's result: fetches that query's next page. Server
  // callers only; an agent resumes by id.
  cursor?: string;
  // A queryId from the ledger: resumes that query from its saved cursor
  resumeQueryId?: string;
  // Rows asked for per page; how many pages run is the judge's call
  want?: number;
  // The most pages this call may read; absent, the judge alone decides
  maxPages?: number;
  // False leaves passes on the tab: no CRM save, no profile opened. Absent, a
  // resumed query keeps what it was started with; a new one saves.
  savePasses?: boolean;
  // The most this call may spend
  maxUsd?: number;
  // Why the agent ran this query; kept with the search for the report
  rationale?: string;
  // Which part of the search this is ("Insulators"), kept on every row found
  tier?: string;
  context: SourcingSearchContext & {
    workspaceMemberId?: string;
    userId?: string;
  };
};

const MAX_NEW_PASSES_LISTED = 60;
const DEFAULT_WANT = 25;
const MAX_WANT = 200;
// Past this one query is sliced, not paged; a source can set a lower cap
const DEFAULT_MAX_ROWS_PER_QUERY = 1000;
// A new search whose first page is this much people already on the tab, with
// the same number of matches as an earlier one, is that search again
const REPEAT_KNOWN_SHARE = 0.8;
const REPEAT_TOTAL_TOLERANCE = 0.02;
const READ_ALL_MAX_ROWS_PER_QUERY = 5000;

export type SourcingStopReason =
  | 'no_pass_on_page'
  // Several pages in a row with undecided people and no pass
  | 'only_undecided'
  | 'target_met'
  | 'row_cap'
  // The caller's own maxPages; resume to read on
  | 'page_cap'
  | 'exhausted'
  // The worker is restarting: the cursor carries on from here
  | 'interrupted'
  | 'repeat'
  | 'budget'
  | 'unjudged'
  | 'source_error'
  // Rows a tool handed in (recordBatch): no paging of its own
  | 'batch';

type SearchEvent = Extract<SourcingLedgerEvent, { kind: 'search' }>;

type RecordRowsOptions = {
  spec?: SourcingSpec;
  request?: string;
  judge: boolean;
  queryId?: string;
  fingerprint?: string;
  providerTotal?: number | null;
  exhausted?: boolean;
  capped?: boolean;
  stage?: 'snapshot' | 'profile';
  resultSetId?: string;
  cursor?: string;
  pagesLeft?: number | null;
  tier?: string;
  savePasses?: boolean;
};

type JudgedCounts = { pass: number; unknown: number; fail: number };

const SAMPLE_SIZE = 5;
const TOP_FAIL_REASONS = 3;

const isSearchEvent = (event: SourcingLedgerEvent): event is SearchEvent =>
  event.kind === 'search';

// Rows of a judged page that came back without a verdict
const unjudgedOf = (event: SearchEvent): number =>
  isDefined(event.judged)
    ? Math.max(
        event.fetched -
          event.duplicates -
          event.judged.pass -
          event.judged.unknown -
          event.judged.fail,
        0,
      )
    : 0;

const countVerdicts = (
  rows: OutreachRow[],
  verdicts: Map<string, JudgementOutcome>,
): JudgedCounts => {
  const counts: JudgedCounts = { pass: 0, unknown: 0, fail: 0 };

  for (const row of rows) {
    const outcome = verdicts.get(row.key)?.outcome;

    if (outcome !== undefined) {
      counts[outcome] += 1;
    }
  }

  return counts;
};

// The one place a search's rows become tab rows, a ledger event and spend, so
// every source reports the same counts.
@Injectable()
export class SourcingService {
  private readonly logger = new Logger(SourcingService.name);

  constructor(
    private readonly sourcingLedgerService: SourcingLedgerService,
    private readonly writeSearchRowsToProjectTabService: WriteSearchRowsToProjectTabService,
    @Optional()
    private readonly sourcingBudgetService?: SourcingBudgetService,
    @Optional()
    private readonly outreachTabDedupeService?: OutreachTabDedupeService,
    @Optional()
    private readonly sourcingJudgeService?: SourcingJudgeService,
    @Optional()
    private readonly projectFitmentRubricService?: ProjectFitmentRubricService,
    @Optional()
    @InjectMessageQueue(MessageQueue.contactEnrichmentQueue)
    private readonly enrichQueue?: MessageQueueService,
    @Optional()
    private readonly outreachPeopleCacheService?: OutreachPeopleCacheService,
    @Optional()
    private readonly projectSourcingMandateService?: ProjectSourcingMandateService,
  ) {}

  // The per-tool search path: the caller already ran the provider. Undefined
  // when the tool is not a search source or its output is not recognised, so
  // the caller returns the raw output unchanged.
  async recordSearchResults(
    toolName: string,
    args: Record<string, unknown>,
    parsed: object,
    context: SourcingSearchContext,
  ): Promise<Record<string, unknown> | undefined> {
    if (!isOutreachTabSourceTool(toolName)) {
      return undefined;
    }

    try {
      const normalized =
        normalizeToolOutputToTabRows(toolName, args, parsed) ??
        buildEmptyTabShape(toolName, args, parsed);

      if (!isDefined(normalized)) {
        return undefined;
      }

      const projectId = isNonEmptyString(args.projectId)
        ? args.projectId.trim()
        : '';

      if (projectId === '') {
        return this.missingProjectResult(normalized, parsed);
      }

      // Judged against the brief like a paged search, so it reports the same
      // quality numbers
      const events = await this.sourcingLedgerService.read(
        context.workspaceId,
        projectId,
      );
      const brief = latestBriefForThread(events, context.threadId);
      const mandate = await this.mandateOf(context.workspaceId, projectId);
      const { result } = await this.recordRows(
        toolName,
        normalized,
        this.extractPaging(parsed),
        {
          workspaceId: context.workspaceId,
          projectId,
          threadId: context.threadId,
        },
        {
          judge: true,
          ...(isDefined(brief) && {
            spec: resolveSourcingSpec(brief, mandate),
            request: resolveJudgeRequest(brief, mandate),
          }),
          fingerprint: fingerprintQuery(toolName, JSON.stringify(args)),
        },
      );

      return result;
    } catch (error) {
      this.logger.warn(
        `Could not route ${toolName} results to the project tab: ${
          error instanceof Error ? error.message : String(error)
        }`,
      );

      return undefined;
    }
  }

  // One query, end to end: guard, repeat check, then page by page: budget,
  // fetch, dedupe (batch, tab, CRM), judge, tab, ledger, spend. Paging follows
  // the judge: it goes on while a page holds a row that passed or might pass,
  // and stops at the target, the source's row cap or the end of the query. There
  // is no time limit: a call takes as long as its pages do. Rows never go back to the model.
  async runQuery(
    input: RunSourcingQueryInput,
  ): Promise<Record<string, unknown>> {
    const { context, reader, toolName } = input;
    const projectId = context.projectId ?? '';

    watchForShutdown();

    if (projectId === '') {
      return {
        error:
          'projectId is required. Pass the project id whose tab should receive the rows (create_one_project or find_many_projects returns it), then retry.',
      };
    }

    const workspaceId = context.workspaceId;
    const events = await this.sourcingLedgerService.read(
      workspaceId,
      projectId,
    );
    let cursorText = input.cursor;
    let savePasses = input.savePasses ?? true;

    if (isNonEmptyString(input.resumeQueryId)) {
      const saved = events
        .filter(isSearchEvent)
        .filter((event) => event.queryId === input.resumeQueryId)
        .at(-1);

      if (!isDefined(saved)) {
        return {
          error: `No saved query "${input.resumeQueryId}" on this project's ledger. get_sourcing_ledger lists queryIds; queries run before saved cursors existed cannot be resumed.`,
        };
      }

      if (!isNonEmptyString(saved.cursor)) {
        return {
          error: `Query "${input.resumeQueryId}" has no page left to fetch (${saved.exhausted === true ? 'exhausted' : 'at the row cap'}). Run a new or sliced query.`,
          pagesLeft: saved.pagesLeft ?? 0,
        };
      }

      cursorText = saved.cursor;
      savePasses = input.savePasses ?? saved.savePasses ?? true;
    }

    const resumed = isNonEmptyString(cursorText)
      ? decodeSourcingCursor(cursorText)
      : undefined;

    if (isNonEmptyString(cursorText) && resumed === undefined) {
      return {
        error:
          'cursor is not one this tool returned. Pass the cursor from the previous result unchanged, or run a new query.',
      };
    }

    if (resumed !== undefined && !searchToolMatches(reader, resumed)) {
      const owner = SOURCING_SEARCH_TOOLS.find((spec) =>
        searchToolMatches(spec, resumed),
      );

      return {
        error: `That query was not run with ${toolName}. Resume it with ${owner?.name ?? `the ${resumed.source} search tool`}.`,
      };
    }

    const { sourceKey } = reader;
    const entity = resumed?.entity ?? reader.entity ?? input.entity;
    const query = resumed?.query ?? input.query ?? {};

    if (entity !== 'people' && entity !== 'company') {
      return { error: 'entity must be "people" or "company".' };
    }

    const brief = latestBriefForThread(events, context.threadId);

    // Without a brief nothing can be judged, so a search would read one
    // unjudged page and stop. Refuse before fetching; it costs nothing.
    if (!isDefined(brief)) {
      return {
        error:
          'No brief is recorded for this conversation, so rows cannot be judged and paging cannot follow the judge. Call get_sourcing_ledger with a brief first (who, criteria, target count, projectId, sources; naukriProfileCredits for Resdex), then run this query again. Nothing was fetched.',
      };
    }

    const mandate = await this.mandateOf(workspaceId, projectId);
    const spec = resolveSourcingSpec(brief, mandate);
    const refusal = sourceRefusalForKey(sourceKey, brief.sources);

    if (isDefined(refusal)) {
      return { error: refusal };
    }

    const queryRefusal = isDefined(resumed)
      ? null
      : (reader.refuseQuery?.(query, spec) ?? null);

    if (queryRefusal !== null) {
      return { error: queryRefusal, refused: true };
    }

    let variant = resumed?.variant ?? reader.variant;
    let pageToken = resumed?.pageToken;
    const pageFingerprint = () =>
      fingerprintQuery(
        sourceKey,
        JSON.stringify({ entity, variant, query, pageToken }),
      );
    const earlier = events
      .filter(isSearchEvent)
      .find((event) => event.fingerprint === pageFingerprint());

    if (isDefined(earlier) && reader.readsOpenPage !== true) {
      return this.repeatResult(
        earlier,
        events,
        spec,
        brief?.target ?? null,
        context.threadId,
      );
    }

    const costPerRecord = SOURCING_COST_PER_RECORD_USD[sourceKey] ?? 0;
    const pageWant = Math.min(
      Math.max(1, Math.floor(input.want ?? DEFAULT_WANT)),
      MAX_WANT,
    );
    let maxRows =
      SOURCING_MAX_ROWS_PER_QUERY[sourceKey] ?? DEFAULT_MAX_ROWS_PER_QUERY;
    let readAll = false;
    const queryId = resumed?.queryId ?? v4();
    const resultSetId = WriteSearchRowsToProjectTabService.newResultSetId();
    const pages: Array<Record<string, unknown>> = [];
    const newEvents: SearchEvent[] = [];
    const ignored = new Set<string>();
    const resolvedNames = new Set<string>();
    let fetchedTotal = resumed?.fetchedSoFar ?? 0;
    let providerTotal: number | null = null;
    let spentUsd = 0;
    let stopReason: SourcingStopReason | undefined;
    let stopDetail: string | undefined;
    let lastPageLimit = pageWant;
    let pagesWithoutPass = 0;

    for (let page = 0; stopReason === undefined; page += 1) {
      const capRemaining = maxRows - fetchedTotal;

      if (capRemaining <= 0) {
        stopReason = 'row_cap';
        break;
      }

      if (page > 0 && isShuttingDown()) {
        stopReason = 'interrupted';
        break;
      }

      let limit = Math.min(pageWant, capRemaining);

      // maxUsd caps the whole call by lowering what each page asks for
      if (costPerRecord > 0 && input.maxUsd !== undefined) {
        limit = Math.min(
          limit,
          Math.floor((input.maxUsd - spentUsd) / costPerRecord),
        );

        if (limit < 1) {
          if (page === 0) {
            return {
              error: `maxUsd $${input.maxUsd} does not cover one ${sourceKey} record ($${costPerRecord}).`,
            };
          }

          stopReason = 'budget';
          break;
        }
      }

      if (
        SOURCING_PAID_SOURCE_KEYS.has(sourceKey) &&
        isDefined(this.sourcingBudgetService)
      ) {
        const budget = await this.sourcingBudgetService.check({
          workspaceId,
          projectId,
          estimatedUsd: limit * costPerRecord,
          tool: toolName,
        });

        if (!budget.allowed) {
          if (page === 0) {
            return { error: budget.message, spend: budget.status };
          }

          stopReason = 'budget';
          stopDetail = budget.message;
          break;
        }
      }

      const fingerprint = pageFingerprint();
      let fetched: SourcingPage;
      const fetchPage = () =>
        reader.fetchPage({
          entity,
          variant,
          query,
          pageToken,
          limit,
          context: {
            workspaceId,
            workspaceMemberId: context.workspaceMemberId,
            userId: context.userId,
            projectId,
            threadId: context.threadId,
          },
        });

      try {
        // A dropped connection to the sandbox must not end a long search
        fetched = await fetchPage().catch((error: unknown) => {
          if (
            reader.retryDroppedConnection === true &&
            error instanceof Error &&
            /fetch failed|ECONNRESET|socket hang up/i.test(error.message)
          ) {
            return fetchPage();
          }

          throw error;
        });
      } catch (error) {
        if (page === 0) {
          if (error instanceof SourcingQueryRefusedError) {
            return { error: error.message, refused: true };
          }

          throw error;
        }

        // Pages already fetched are on the tab and the ledger; keep them and
        // hand back the cursor for the page that failed
        stopReason = 'source_error';
        stopDetail = error instanceof Error ? error.message : String(error);
        break;
      }

      lastPageLimit = limit;

      if (fetched.readAll === true && !readAll) {
        readAll = true;
        maxRows = Math.max(maxRows, READ_ALL_MAX_ROWS_PER_QUERY);
      }

      // A page can overshoot the cap (Naukri: 160 a page against 1,000)
      const capRemainingForPage = maxRows - fetchedTotal;
      const rows = fetched.normalized.rows.slice(0, capRemainingForPage);
      const exhausted =
        fetched.nextPageToken === undefined ||
        fetched.normalized.rows.length === 0;

      providerTotal ??= fetched.providerTotal;
      variant = fetched.variant ?? variant;
      fetched.ignoredParameters?.forEach((parameter) => ignored.add(parameter));
      fetched.resolvedNames?.forEach((name) => resolvedNames.add(name));
      fetchedTotal += rows.length;
      spentUsd += fetched.costUsd;
      pageToken = fetched.nextPageToken;

      const position = this.queryPosition({
        providerTotal,
        maxRows,
        fetchedTotal,
        exhausted,
        pageSize: limit,
      });
      const cursor =
        exhausted || fetchedTotal >= maxRows || pageToken === undefined
          ? undefined
          : encodeSourcingCursor({
              source: sourceKey,
              entity,
              ...(variant !== undefined && { variant }),
              query,
              pageToken,
              fetchedSoFar: fetchedTotal,
              queryId,
            });

      const { result, event } = await this.recordRows(
        `${sourceKey}${variant !== undefined ? `:${variant}` : ''}`,
        {
          ...fetched.normalized,
          rows,
          label:
            // The open page names itself by a session id, which tells the agent
            // nothing about what was searched when it plans the next one
            (reader.readsOpenPage === true &&
              [
                [input.tier, input.rationale]
                  .filter(isNonEmptyString)
                  .join(': '),
                reader.describeQuery?.(query),
              ]
                .filter(isNonEmptyString)
                .join(' ')) ||
            fetched.normalized.label ||
            query.keywords ||
            query.text ||
            query.url ||
            JSON.stringify(query.filters ?? {}),
          spentUsd: Math.round(fetched.costUsd * 1000) / 1000,
        },
        {},
        {
          workspaceId,
          projectId,
          threadId: context.threadId,
          workspaceMemberId: context.workspaceMemberId,
          userId: context.userId,
        },
        {
          judge: true,
          spec,
          request: resolveJudgeRequest(brief, mandate),
          queryId,
          fingerprint,
          ...(isNonEmptyString(input.tier) && { tier: input.tier.trim() }),
          providerTotal,
          exhausted,
          capped: position.capped,
          stage: fetched.stage,
          resultSetId,
          ...(cursor !== undefined && { cursor }),
          pagesLeft: position.pagesLeft,
          savePasses,
        },
      );

      pages.push(result);
      newEvents.push(event);

      if (exhausted) {
        stopReason = 'exhausted';
        break;
      }

      if (!isDefined(event.judged)) {
        // No brief or no judge: the pass rule cannot run, so one page per call
        stopReason = 'unjudged';
        break;
      }

      const progress = this.progressOf(
        [...events, ...newEvents],
        spec,
        brief?.target ?? null,
        context.threadId,
      );

      if (input.maxPages !== undefined && page + 1 >= input.maxPages) {
        stopReason = 'page_cap';
        break;
      }

      // A job's applicants are read to the end: free, and the recruiter wants
      // every one of them on the tab, judged
      if (readAll) {
        continue;
      }

      if (progress.remainingToTarget === 0) {
        stopReason = 'target_met';
        break;
      }

      if (reader.readsOpenPage === true) {
        const repeated =
          page === 0 && !isDefined(resumed)
            ? this.findRepeatedSearch(events, event, variant)
            : undefined;

        if (isDefined(repeated)) {
          stopReason = 'repeat';
          stopDetail =
            repeated.exhausted === true
              ? `This is the search already read to its end as query ${repeated.queryId} ("${repeated.query}"). Its people are on the tab. Change the filters or go to the next part of the plan.`
              : `This is query ${repeated.queryId} ("${repeated.query}") again. Continue it with resumeQueryId "${repeated.queryId}" instead of starting over.`;
        }

        // The judge is failing: reading on would only pile up unjudged people
        if (
          unjudgedOf(event) > 0 &&
          event.judged.pass + event.judged.unknown === 0
        ) {
          stopReason = 'unjudged';
        }

        // Reading on is free and people already judged are not judged again, so
        // one page without a pass does not end the search
        continue;
      }

      // A page of rows already on the tab says nothing about the query's
      // quality, so only a page with new rows can stop it
      if (
        event.newUnique > 0 &&
        event.judged.pass + event.judged.unknown === 0
      ) {
        // Rows without a verdict may hold passes: the page proves nothing yet
        stopReason = unjudgedOf(event) > 0 ? 'unjudged' : 'no_pass_on_page';
        break;
      }

      if (event.judged.pass > 0) {
        pagesWithoutPass = 0;
      } else if (event.newUnique > 0) {
        pagesWithoutPass += 1;
      }

      // A caller that named a number of pages gets them
      if (
        input.maxPages === undefined &&
        pagesWithoutPass >= SOURCING_MAX_PAGES_WITHOUT_PASS
      ) {
        stopReason = 'only_undecided';
      }
    }

    return this.summarizeQuery({
      pages,
      newEvents,
      events,
      spec,
      brief,
      context,
      queryId,
      variant,
      rationale: input.rationale,
      providerTotal,
      fetchedTotal,
      maxRows,
      pageSize: lastPageLimit,
      spentUsd,
      stopReason: stopReason ?? 'interrupted',
      stopDetail,
      ignoredParameters: [...ignored],
      resolvedNames: [...resolvedNames],
      // The last page's own cursor: none once that page exhausted the query
      cursor: newEvents.at(-1)?.cursor,
      workspaceId,
      projectId,
    });
  }

  // Rows a tool already holds (a Naukri Excel or full-profile payload): the
  // same dedupe, judge, tab and ledger path as a search, and the same result
  async recordBatch(input: {
    toolName: string;
    normalized: NormalizedToolOutput;
    stage?: 'snapshot' | 'profile';
    context: SourcingSearchContext & {
      projectId: string;
      workspaceMemberId?: string;
      userId?: string;
    };
  }): Promise<Record<string, unknown>> {
    const { context, normalized } = input;
    const events = await this.sourcingLedgerService.read(
      context.workspaceId,
      context.projectId,
    );
    const brief = latestBriefForThread(events, context.threadId);
    const mandate = await this.mandateOf(
      context.workspaceId,
      context.projectId,
    );
    const spec =
      isDefined(brief) || isDefined(mandate)
        ? resolveSourcingSpec(brief, mandate)
        : undefined;
    const queryId = v4();
    const { result, event } = await this.recordRows(
      input.toolName,
      normalized,
      {},
      context,
      {
        judge: true,
        spec,
        request: resolveJudgeRequest(brief, mandate),
        queryId,
        fingerprint: fingerprintQuery(
          input.toolName,
          JSON.stringify(normalized.rows.map((row) => row.key)),
        ),
        exhausted: true,
        ...(input.stage !== undefined && { stage: input.stage }),
      },
    );

    return this.summarizeQuery({
      pages: [result],
      newEvents: [event],
      events,
      spec,
      brief,
      context,
      queryId,
      variant: undefined,
      rationale: undefined,
      providerTotal: null,
      fetchedTotal: normalized.rows.length,
      maxRows: DEFAULT_MAX_ROWS_PER_QUERY,
      pageSize: Math.max(normalized.rows.length, 1),
      spentUsd: 0,
      stopReason: 'batch',
      stopDetail: undefined,
      ignoredParameters: [],
      resolvedNames: [],
      cursor: undefined,
      workspaceId: context.workspaceId,
      projectId: context.projectId,
    });
  }

  private findRepeatedSearch(
    events: SourcingLedgerEvent[],
    first: SearchEvent,
    variant: string | undefined,
  ): SearchEvent | undefined {
    const total = first.providerTotal;

    if (
      variant !== 'resdex' ||
      !isDefined(total) ||
      first.fetched === 0 ||
      first.alreadyKnown / first.fetched < REPEAT_KNOWN_SHARE
    ) {
      return undefined;
    }

    // The last page of a query says where it stands
    return events
      .filter(isSearchEvent)
      .filter(
        (event) =>
          isNonEmptyString(event.queryId) &&
          event.tool === first.tool &&
          isDefined(event.providerTotal) &&
          Math.abs(event.providerTotal - total) <=
            total * REPEAT_TOTAL_TOLERANCE &&
          (event.exhausted === true || isNonEmptyString(event.cursor)),
      )
      .at(-1);
  }

  // Where the query stands after a page. pagesLeft counts the provider's
  // pages past this one even beyond the row cap, so the agent knows how much
  // a slice of the query could still reach.
  private queryPosition({
    providerTotal,
    maxRows,
    fetchedTotal,
    exhausted,
    pageSize,
  }: {
    providerTotal: number | null;
    maxRows: number;
    fetchedTotal: number;
    exhausted: boolean;
    pageSize: number;
  }): {
    capped: boolean;
    fetchableRemaining: number | null;
    pagesLeft: number | null;
  } {
    const capped = providerTotal !== null && providerTotal > maxRows;
    const reachable =
      providerTotal === null ? null : Math.min(providerTotal, maxRows);

    return {
      capped,
      fetchableRemaining: exhausted
        ? 0
        : reachable === null
          ? null
          : Math.max(reachable - fetchedTotal, 0),
      pagesLeft: exhausted
        ? 0
        : providerTotal === null
          ? null
          : Math.ceil(
              Math.max(providerTotal - fetchedTotal, 0) / Math.max(pageSize, 1),
            ),
    };
  }

  // One result for every page this call fetched, in the same contract a
  // single page returns, plus the query's running totals
  private async summarizeQuery(input: {
    pages: Array<Record<string, unknown>>;
    newEvents: SearchEvent[];
    events: SourcingLedgerEvent[];
    spec: SourcingSpec | undefined;
    brief: ReturnType<typeof latestBriefForThread>;
    context: RunSourcingQueryInput['context'];
    queryId: string;
    variant: string | undefined;
    rationale: string | undefined;
    providerTotal: number | null;
    fetchedTotal: number;
    maxRows: number;
    pageSize: number;
    spentUsd: number;
    stopReason: SourcingStopReason;
    stopDetail: string | undefined;
    ignoredParameters: string[];
    resolvedNames: string[];
    cursor: string | undefined;
    workspaceId: string;
    projectId: string;
  }): Promise<Record<string, unknown>> {
    const { pages, newEvents } = input;
    const sum = (key: string) =>
      pages.reduce(
        (total, page) =>
          total + (typeof page[key] === 'number' ? (page[key] as number) : 0),
        0,
      );
    const judgedEvents = newEvents.filter((event) => isDefined(event.judged));
    const judged = judgedEvents.reduce(
      (total, event) => ({
        pass: total.pass + (event.judged?.pass ?? 0),
        unknown: total.unknown + (event.judged?.unknown ?? 0),
        fail: total.fail + (event.judged?.fail ?? 0),
      }),
      { pass: 0, unknown: 0, fail: 0 },
    );
    const unjudged = newEvents.reduce(
      (total, event) => total + unjudgedOf(event),
      0,
    );
    const lastJudgedPage = [...pages]
      .reverse()
      .find((page) => isDefined(page.sample));
    const last = pages.at(-1) ?? {};
    const fetched = sum('fetched');
    const newRows = sum('newRows');
    const exhausted = input.stopReason === 'exhausted';
    const position = this.queryPosition({
      providerTotal: input.providerTotal,
      maxRows: input.maxRows,
      fetchedTotal: input.fetchedTotal,
      exhausted,
      pageSize: input.pageSize,
    });
    // The query's passes over every call, so a resumed query reports its whole
    // count, not this call's
    const judgedPassTotal = [...input.events, ...newEvents]
      .filter(isSearchEvent)
      .filter((event) => event.queryId === input.queryId)
      .reduce((total, event) => total + (event.judged?.pass ?? 0), 0);
    const progress = this.progressOf(
      [...input.events, ...newEvents],
      input.spec,
      input.brief?.target ?? null,
      input.context.threadId,
    );
    const spend = isDefined(this.sourcingBudgetService)
      ? await this.sourcingBudgetService
          .getStatus(input.workspaceId, input.projectId)
          .catch(() => undefined)
      : undefined;
    const ephemeralError = pages.find((page) =>
      isNonEmptyString(page.ephemeralError),
    )?.ephemeralError;

    return {
      entity: last.entity,
      source: last.source,
      queryId: input.queryId,
      ...(input.variant !== undefined && { variant: input.variant }),
      ...(isNonEmptyString(input.rationale) && {
        rationale: input.rationale,
      }),
      pagesFetched: pages.length,
      fetched,
      duplicates: sum('duplicates'),
      resultSetId: last.resultSetId,
      written: sum('written'),
      newRows,
      alreadyOnTab: sum('alreadyOnTab'),
      alreadyInCrm: sum('alreadyInCrm'),
      ...(fetched === 0 && { emptyResult: true }),
      ...(input.spentUsd > 0 && {
        costUsd: Math.round(input.spentUsd * 1000) / 1000,
      }),
      ...(isDefined(ephemeralError) && { ephemeralError }),
      ...(judgedEvents.length === 0 &&
        fetched > 0 && {
          judgeSkipped: isDefined(input.spec)
            ? 'judge unavailable'
            : 'no sourcing brief for this thread: record one with get_sourcing_ledger (role, location, experience, must-haves), then re-score the tab',
        }),
      ...(judgedEvents.length > 0 && {
        judged,
        ...(unjudged > 0 && {
          unjudged,
          unjudgedNote:
            'The judge gave no verdict on these rows (its calls failed, often because AI credits ran low). They are on the tab. Call rejudge_project_people with action "run" and scope "unjudged" before you report or resume; if it still leaves rows, tell the recruiter how many are not judged and why.',
        }),
        qualifiedNew: sum('qualifiedNew'),
        newPasses: pages
          .flatMap((page) =>
            Array.isArray(page.newPasses) ? page.newPasses : [],
          )
          .slice(0, MAX_NEW_PASSES_LISTED),
        precision: computeSourcingPrecision(judged),
        topFailReasons: lastJudgedPage?.topFailReasons ?? [],
        sample: lastJudgedPage?.sample ?? [],
      }),
      fetchedTotal: input.fetchedTotal,
      judgedPassTotal,
      providerTotal: input.providerTotal,
      fetchableRemaining: position.fetchableRemaining,
      pagesLeft: position.pagesLeft,
      ...(position.capped && { capped: true }),
      ...(input.ignoredParameters.length > 0 && {
        ignoredParameters: input.ignoredParameters,
      }),
      ...(input.resolvedNames.length > 0 && {
        resolvedNames: input.resolvedNames,
      }),
      ...(input.cursor !== undefined && { cursor: input.cursor }),
      stopReason: input.stopReason,
      ...(input.stopDetail !== undefined && { stopDetail: input.stopDetail }),
      progress,
      ...(isDefined(spend) && { spend }),
      advice: buildSourcingAdvice({
        returned: fetched,
        newRows,
        judged,
        exhausted,
        capped: position.capped,
        remainingToTarget: progress.remainingToTarget,
        stopReason: input.stopReason,
      }),
      ...(newEvents.at(-1)?.savePasses === false && {
        passesNotSaved:
          'savePasses was false: passes are on the tab only, not in the CRM, and no profile was opened. save_people_to_crm saves them once the recruiter agrees.',
      }),
      nextStep: last.nextStep,
    };
  }

  private async recordRows(
    toolName: string,
    normalized: NormalizedToolOutput,
    paging: Record<string, unknown>,
    context: SourcingSearchContext & { projectId: string },
    options: RecordRowsOptions,
  ): Promise<{ result: Record<string, unknown>; event: SearchEvent }> {
    const { workspaceId, projectId } = context;
    const rows = normalized.rows;
    const uniqueRows = [...new Map(rows.map((row) => [row.key, row])).values()];
    const duplicates = rows.length - uniqueRows.length;

    const crmKeys = await this.findCrmKeys(
      workspaceId,
      normalized.entity,
      uniqueRows,
    );
    const criteriaFingerprint = isDefined(options.spec)
      ? fingerprintCriteria(
          buildSnapshotCriteriaFromSpec(options.spec, normalized.entity),
        )
      : undefined;
    // Searches overlap, and judging a person twice on the same criteria only
    // costs money: a verdict the tab already holds is used as it is
    const tabPeople =
      options.judge && normalized.entity === 'people'
        ? ((await this.outreachPeopleCacheService?.get(workspaceId, projectId))
            ?.people ?? [])
        : [];
    const known = readCurrentVerdicts({
      people: tabPeople,
      criteriaFingerprint,
      stage: options.stage ?? 'snapshot',
    });

    // Someone decided from another database keeps that result: this snapshot
    // may show less (no years on LinkedIn) and would undo it. An undecided
    // person is judged again, since a second source may settle it.
    if (known.size > 0) {
      for (const [rowKey, tabId] of matchRowsToTab(tabPeople, uniqueRows)) {
        const verdict = known.get(tabId);

        if (isDefined(verdict) && verdict.outcome !== 'unknown') {
          known.set(rowKey, verdict);
        }
      }
    }

    const newVerdicts =
      options.judge && isDefined(options.spec)
        ? await this.judgeRows(
            workspaceId,
            normalized,
            uniqueRows.filter((row) => !known.has(row.key)),
            options,
          )
        : new Map<string, SourcingJudgement>();
    const verdicts = new Map<string, JudgementOutcome>(newVerdicts);

    for (const row of uniqueRows) {
      const verdict = known.get(row.key);

      if (isDefined(verdict)) {
        verdicts.set(row.key, verdict);
      }
    }

    // The rubric that scored this search is the one a later CV or conversation
    // re-score must use, so it is copied onto the project before the ledger
    // (a 30-day cache) can expire
    if (isDefined(options.spec) && verdicts.size > 0) {
      await this.projectFitmentRubricService
        ?.save({
          workspaceId,
          projectId,
          criteria: buildSnapshotCriteriaFromSpec(
            options.spec,
            normalized.entity,
          ),
          threshold: getFitmentThreshold(),
        })
        .catch((error: unknown) => {
          this.logger.warn(
            `Could not save the fitment rubric: ${error instanceof Error ? error.message : String(error)}`,
          );
        });
    }

    const stamped = rows.map((row) =>
      this.stampRow(
        row,
        crmKeys,
        newVerdicts,
        options.stage ?? 'snapshot',
        criteriaFingerprint,
        options.tier,
      ),
    );
    const tab = await this.writeSearchRowsToProjectTabService.write({
      projectId,
      entity: normalized.entity,
      rows: stamped,
      context: { workspaceId, threadId: context.threadId },
      ...(options.resultSetId !== undefined && {
        resultSetId: options.resultSetId,
      }),
    });

    // Passing people go to the CRM and get their full profile in the
    // background, while the next page is fetched
    const passKeys = uniqueRows
      .filter(
        (row) =>
          verdicts.get(row.key)?.outcome === 'pass' && !crmKeys.has(row.key),
      )
      .map((row) => row.key);
    // Already-saved Resdex passes found again carry a fresh preview link; the
    // enrich job reopens the ones whose earlier link expired unread
    const refreshKeys = uniqueRows
      .filter(
        (row) =>
          verdicts.get(row.key)?.outcome === 'pass' &&
          crmKeys.has(row.key) &&
          row.otherFields?.dataSource === 'resdex_naukri',
      )
      .map((row) => row.key);

    if (
      options.savePasses !== false &&
      normalized.entity === 'people' &&
      passKeys.length + refreshKeys.length > 0
    ) {
      await this.enrichQueue
        ?.add<SourcingEnrichPassesJobData>(
          SOURCING_ENRICH_PASSES_JOB_NAME,
          {
            workspaceId,
            projectId,
            rowKeys: passKeys,
            ...(refreshKeys.length > 0 && { refreshKeys }),
            ...(context.threadId !== undefined && {
              threadId: context.threadId,
            }),
            ...(context.workspaceMemberId !== undefined && {
              workspaceMemberId: context.workspaceMemberId,
            }),
            ...(context.userId !== undefined && { userId: context.userId }),
          },
          { retryLimit: 1 },
        )
        .catch((error: unknown) =>
          this.logger.warn(
            `Could not queue enrichment of ${passKeys.length} passes: ${error instanceof Error ? error.message : String(error)}`,
          ),
        );
    }

    const judged = countVerdicts(uniqueRows, verdicts);
    const createdKeys = new Set(tab.createdRowIds);
    const newPassRows = uniqueRows.filter(
      (row) =>
        createdKeys.has(row.key) && verdicts.get(row.key)?.outcome === 'pass',
    );
    const qualifiedNew = newPassRows.length;
    const alreadyInCrm = uniqueRows.filter((row) =>
      crmKeys.has(row.key),
    ).length;
    const emptyResult = rows.length === 0;

    const event: SearchEvent = {
      kind: 'search',
      at: new Date().toISOString(),
      source: normalized.source,
      entity: normalized.entity,
      query: normalized.label || toolName,
      fetched: rows.length,
      duplicates,
      newUnique: tab.newRows,
      alreadyKnown: tab.alreadyOnTab,
      spentUsd: normalized.spentUsd ?? 0,
      tool: toolName,
      alreadyInCrm,
      // The per-tool path has no provider total; there only an empty page is
      // known to be the end
      providerTotal: options.providerTotal ?? null,
      exhausted: options.exhausted ?? emptyResult,
      ...(options.capped === true && { capped: true }),
      ...(options.queryId !== undefined && { queryId: options.queryId }),
      ...(options.fingerprint !== undefined && {
        fingerprint: options.fingerprint,
      }),
      ...(verdicts.size > 0 && { judged, qualifiedNew }),
      ...(options.cursor !== undefined && { cursor: options.cursor }),
      ...(options.pagesLeft !== undefined && { pagesLeft: options.pagesLeft }),
      ...(options.savePasses === false && { savePasses: false }),
      // Progress toward a target is counted per thread, so a new chat in a
      // project that already holds rows does not start at its target
      ...(context.threadId !== undefined && { threadId: context.threadId }),
    };

    await this.sourcingLedgerService.append(workspaceId, projectId, event);
    await this.recordSpend(normalized.spentUsd, context);

    const nextStep = emptyResult
      ? 'The search returned no rows. It is recorded for coverage; the tab is unchanged.'
      : tab.error === undefined
        ? `${tab.summary} To create CRM records call save_companies_to_crm with the same projectId. Use read_project_people to read the tab.`
        : `The search returned rows but the tab write failed: ${tab.error}. Retry the search.`;

    const result: Record<string, unknown> = {
      entity: normalized.entity,
      source: normalized.source,
      fetched: rows.length,
      duplicates,
      resultSetId: tab.resultSetId,
      written: tab.written,
      // Rows new to the project tab vs rows that merged into one already
      // there: only newRows are this search's finds
      newRows: tab.newRows,
      alreadyOnTab: tab.alreadyOnTab,
      alreadyInCrm,
      ...(emptyResult && { emptyResult: true }),
      ...(normalized.spentUsd !== undefined
        ? { costUsd: normalized.spentUsd }
        : {}),
      ...(tab.error !== undefined && { ephemeralError: tab.error }),
      ...(verdicts.size > 0 && {
        judged,
        qualifiedNew,
        newPasses: newPassRows.map((row) =>
          [row.name, row.title, row.companyName]
            .filter(isNonEmptyString)
            .join(' | '),
        ),
        precision: computeSourcingPrecision(judged),
        topFailReasons: this.topFailReasons(
          verdicts,
          options.spec,
          normalized.entity,
        ),
        sample: this.sampleOf(uniqueRows, verdicts),
      }),
      ...paging,
      nextStep,
    };

    return { result, event };
  }

  private missingProjectResult(
    normalized: NormalizedToolOutput,
    parsed: object,
  ): Record<string, unknown> {
    return {
      error:
        'projectId is required. Pass the project id whose tab should receive the rows (create_one_project or find_many_projects returns it), then retry.',
      entity: normalized.entity,
      source: normalized.source,
      fetched: normalized.rows.length,
      added: 0,
      duplicates: 0,
      total: 0,
      ephemeralWritten: 0,
      ...this.extractPaging(parsed),
      nextStep:
        'Nothing was written. Open or name a project, then run the search again.',
    };
  }

  // A rerun of a query (same page) spends nothing and adds nothing
  private repeatResult(
    earlier: SearchEvent,
    events: SourcingLedgerEvent[],
    spec: SourcingSpec | undefined,
    briefTarget: number | null,
    threadId: string | undefined,
  ): Record<string, unknown> {
    return {
      repeatOf: earlier.queryId ?? earlier.at,
      entity: earlier.entity,
      source: earlier.source,
      fetched: earlier.fetched,
      newRows: earlier.newUnique,
      alreadyOnTab: earlier.alreadyKnown,
      ...(earlier.judged !== undefined && { judged: earlier.judged }),
      progress: this.progressOf(events, spec, briefTarget, threadId),
      advice: {
        next: 'refine',
        why: 'This exact query and page already ran; a repeat adds nothing. Change the query, or ask for the next page.',
      },
      nextStep:
        'Nothing was fetched or spent: this query already ran with these arguments.',
    };
  }

  // Qualified so far is the judged-pass rows new to the tab, across the
  // searches this thread ran. The target comes from this thread's brief, so
  // counting another chat's rows would report a target already met before the
  // first search. Without a thread (background, MCP) every search counts.
  private progressOf(
    events: SourcingLedgerEvent[],
    spec: SourcingSpec | undefined,
    briefTarget: number | null,
    threadId: string | undefined,
  ): {
    target: number | null;
    qualified: number;
    remainingToTarget: number | null;
  } {
    const target = spec?.target.count ?? briefTarget;
    const found = events
      .filter(isSearchEvent)
      .filter((event) => threadId === undefined || event.threadId === threadId)
      .reduce((sum, event) => sum + (event.qualifiedNew ?? 0), 0);
    // Passes won or lost when changed must-haves were judged again
    const rejudged = events.reduce(
      (sum, event) =>
        event.kind === 'score' &&
        (threadId === undefined || event.threadId === threadId)
          ? sum + (event.qualifiedDelta ?? 0)
          : sum,
      0,
    );
    const qualified = Math.max(found + rejudged, 0);

    return {
      target,
      qualified,
      remainingToTarget:
        target === null ? null : Math.max(target - qualified, 0),
    };
  }

  private async findCrmKeys(
    workspaceId: string,
    entity: NormalizedToolOutput['entity'],
    rows: OutreachRow[],
  ): Promise<Set<string>> {
    if (!isDefined(this.outreachTabDedupeService) || rows.length === 0) {
      return new Set();
    }

    return this.outreachTabDedupeService
      .findExistingCrmKeys({ workspaceId, entity, rows })
      .catch((error: unknown) => {
        this.logger.warn(
          `CRM match failed: ${error instanceof Error ? error.message : String(error)}`,
        );

        return new Set<string>();
      });
  }

  // The project's mandate wins over the thread's brief for who is wanted
  private async mandateOf(workspaceId: string, projectId: string) {
    return (
      (await this.projectSourcingMandateService?.read(
        workspaceId,
        projectId,
      )) ?? null
    );
  }

  private async judgeRows(
    workspaceId: string,
    normalized: NormalizedToolOutput,
    rows: OutreachRow[],
    options: RecordRowsOptions,
  ): Promise<Map<string, SourcingJudgement>> {
    if (
      !isDefined(this.sourcingJudgeService) ||
      !options.spec ||
      rows.length === 0
    ) {
      return new Map();
    }

    return this.sourcingJudgeService.judgeRows({
      workspaceId,
      entity: normalized.entity,
      rows,
      spec: options.spec,
      ...(options.request !== undefined && { request: options.request }),
      ...(options.stage !== undefined && { stage: options.stage }),
    });
  }

  // The tab keeps the verdict and the CRM match on the row, in the keys the
  // funnel and the export_or_dedupe_project_tab dedupe already read. The score
  // is stored 0..100, the same scale the AI column writes, so a sort or a
  // shortlist ranks both kinds of row together.
  private stampRow(
    row: OutreachRow,
    crmKeys: Set<string>,
    verdicts: Map<string, SourcingJudgement>,
    stage: 'snapshot' | 'profile',
    criteriaFingerprint: string | undefined,
    tier: string | undefined,
  ): OutreachRow {
    const verdict = verdicts.get(row.key);
    const inCrm = crmKeys.has(row.key);
    const isResdex = row.otherFields?.dataSource === 'resdex_naukri';

    if (!isDefined(verdict) && !inCrm && !isResdex && !isDefined(tier)) {
      return row;
    }

    return {
      ...row,
      otherFields: {
        ...(row.otherFields ?? {}),
        // A Resdex preview link expires, so the enrich step needs its age
        ...(isResdex && { profileLinkReadAt: new Date().toISOString() }),
        ...(inCrm && { inCrm: true }),
        ...(isDefined(tier) && { searchTier: tier }),
        ...(isDefined(verdict) && {
          ...buildFitmentKeys({
            result: verdict,
            stage,
            reason: verdict.reason,
            ...(criteriaFingerprint !== undefined && { criteriaFingerprint }),
            ...(verdict.breakdown !== undefined && {
              breakdown: verdict.breakdown,
            }),
            ...(verdict.subscores !== undefined && {
              subscores: verdict.subscores,
            }),
          }),
          // A must-have fail leaves the run; the row stays with its reason so
          // includeRejected can show it
          ...(verdict.outcome === 'fail' && {
            sourcingStage: 'rejected',
            sourcingRejectedBy: {
              by: 'judge',
              flags: verdict.failedMustHaves,
              evidence: verdict.reason,
              at: new Date().toISOString(),
            },
          }),
        }),
      },
    };
  }

  private topFailReasons(
    verdicts: Map<string, JudgementOutcome>,
    spec: SourcingSpec | undefined,
    entity: NormalizedToolOutput['entity'],
  ): string[] {
    if (!isDefined(spec)) {
      return [];
    }

    const descriptions = new Map(
      buildSnapshotCriteriaFromSpec(spec, entity).map((criterion) => [
        criterion.key,
        criterion.description.split('\n')[0],
      ]),
    );
    const counts = new Map<string, number>();

    for (const verdict of verdicts.values()) {
      for (const key of verdict.failedMustHaves) {
        counts.set(key, (counts.get(key) ?? 0) + 1);
      }
    }

    return [...counts.entries()]
      .sort((left, right) => right[1] - left[1])
      .slice(0, TOP_FAIL_REASONS)
      .map(([key, count]) => `${descriptions.get(key) ?? key} (${count} rows)`);
  }

  // A few rows with their verdicts, fits and misses both, so the agent can
  // see what the query is really returning
  private sampleOf(
    rows: OutreachRow[],
    verdicts: Map<string, JudgementOutcome>,
  ): Array<Record<string, string>> {
    const judgedRows = rows.filter((row) => verdicts.has(row.key));
    const byOutcome = (outcome: JudgementOutcome['outcome']) =>
      judgedRows.filter((row) => verdicts.get(row.key)?.outcome === outcome);
    const picked = [
      ...byOutcome('pass').slice(0, 2),
      ...byOutcome('fail').slice(0, 2),
      ...byOutcome('unknown').slice(0, 1),
    ].slice(0, SAMPLE_SIZE);

    return picked.map((row) => ({
      name: row.name,
      title: row.title,
      company: row.companyName,
      verdict: verdicts.get(row.key)?.outcome ?? 'unknown',
      why: verdicts.get(row.key)?.reason ?? '',
    }));
  }

  // The provider reports what it billed; add it to the run's spend so the
  // next paid tool sees the smaller remainder
  private async recordSpend(
    costUsd: number | undefined,
    context: SourcingSearchContext,
  ): Promise<void> {
    if (
      typeof costUsd !== 'number' ||
      costUsd <= 0 ||
      !isNonEmptyString(context.projectId)
    ) {
      return;
    }

    await this.sourcingBudgetService
      ?.recordSpend({
        workspaceId: context.workspaceId,
        projectId: context.projectId,
        usd: costUsd,
      })
      .catch(() => undefined);
  }

  // Small paging fields the model needs to ask for the next page
  private extractPaging(parsed: object): Record<string, unknown> {
    const root = (parsed as { result?: unknown }).result ?? parsed;

    if (typeof root !== 'object' || root === null) {
      return {};
    }

    const record = root as Record<string, unknown>;
    const organizations = record.organizations as
      | { pagination?: unknown }
      | undefined;
    const searchResults = record.searchResults as
      | { paging?: unknown; cursor?: unknown }
      | undefined;

    return {
      ...(typeof record.cursor === 'string' ? { cursor: record.cursor } : {}),
      // Pages the server followed for a maxPages call, and why it stopped
      ...(record.autoContinue ? { autoContinue: record.autoContinue } : {}),
      ...(record.paging ? { paging: record.paging } : {}),
      ...(organizations?.pagination
        ? { paging: organizations.pagination }
        : {}),
      ...(searchResults?.paging ? { paging: searchResults.paging } : {}),
    };
  }
}
