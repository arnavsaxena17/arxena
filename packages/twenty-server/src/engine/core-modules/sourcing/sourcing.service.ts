import { Injectable, Logger, Optional } from '@nestjs/common';

import { isNonEmptyString } from '@sniptt/guards';
import { v4 } from 'uuid';
import { isDefined } from 'twenty-shared/utils';

import { buildFitmentKeys } from 'src/engine/core-modules/judge/fitment-keys.util';
import {
  SourcingJudgeService,
  buildSnapshotCriteriaFromSpec,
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
import { SourcingBudgetService } from 'src/engine/core-modules/outreach-command/services/sourcing-budget.service';
import { SourcingLedgerService } from 'src/engine/core-modules/outreach-command/services/sourcing-ledger.service';
import {
  latestBriefForThread,
  type SourcingLedgerEvent,
} from 'src/engine/core-modules/outreach-command/utils/sourcing-ledger.util';
import {
  resolveSourcingSpec,
  type SourcingSpec,
} from 'src/engine/core-modules/outreach-command/utils/sourcing-spec.util';
import {
  SOURCING_COST_PER_RECORD_USD,
  SOURCING_MAX_ROWS_PER_QUERY,
  SOURCING_PAID_SOURCE_KEYS,
} from 'src/engine/core-modules/sourcing/constants/sourcing-paid-source-keys.const';
import { BrightDataSource } from 'src/engine/core-modules/sourcing/sources/bright-data.source';
import { HarvestSource } from 'src/engine/core-modules/sourcing/sources/harvest.source';
import { LinkedinSource } from 'src/engine/core-modules/sourcing/sources/linkedin.source';
import { SerpSource } from 'src/engine/core-modules/sourcing/sources/serp.source';
import { WebLlmSource } from 'src/engine/core-modules/sourcing/sources/web-llm.source';
import {
  SourcingQueryRefusedError,
  type SourcingSource,
  type SourcingSourcePageRequest,
  type SourcingSourceQuery,
} from 'src/engine/core-modules/sourcing/sources/sourcing-source.type';
import {
  buildSourcingAdvice,
  computeSourcingPrecision,
} from 'src/engine/core-modules/sourcing/utils/build-sourcing-advice.util';
import { fingerprintQuery } from 'src/engine/core-modules/sourcing/utils/query-fingerprint.util';
import {
  decodeSourcingCursor,
  encodeSourcingCursor,
} from 'src/engine/core-modules/sourcing/utils/sourcing-cursor.util';
import { sourceRefusalForKey } from 'src/engine/core-modules/tool-provider/utils/sourcing-source-guard.util';
import { WriteSearchRowsToProjectTabService } from 'src/engine/core-modules/tool/tools/outreach-tab-tool/write-search-rows-to-project-tab.service';

export type SourcingSearchContext = {
  workspaceId: string;
  projectId?: string;
  threadId?: string;
};

export type RunSourcingQueryInput = {
  // The SOURCING_SOURCES key of the database to query
  source?: string;
  entity?: OutreachEntity;
  // classic | sales_navigator | recruiter for LinkedIn; omitted, the seat picks
  variant?: string;
  query?: SourcingSourceQuery;
  // From the previous call's result: fetches that query's next page, and
  // replaces source, entity, variant and query
  cursor?: string;
  // How many rows to fetch in this call; the source's pages are followed
  // until this many arrive or the query runs out
  want?: number;
  // The most this call may spend
  maxUsd?: number;
  // Why the agent ran this query; kept with the search for the report
  rationale?: string;
  context: SourcingSearchContext & {
    workspaceMemberId?: string;
    userId?: string;
  };
};

const DEFAULT_WANT = 25;
const MAX_WANT = 200;
// A guard against a provider that keeps returning a next page
const MAX_PAGES_PER_CALL = 10;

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
};

type JudgedCounts = { pass: number; unknown: number; fail: number };

const SAMPLE_SIZE = 5;
const TOP_FAIL_REASONS = 3;

const isSearchEvent = (event: SourcingLedgerEvent): event is SearchEvent =>
  event.kind === 'search';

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
    linkedinSource?: LinkedinSource,
    @Optional()
    harvestSource?: HarvestSource,
    @Optional()
    brightDataSource?: BrightDataSource,
    @Optional()
    serpSource?: SerpSource,
    @Optional()
    webLlmSource?: WebLlmSource,
    @Optional()
    private readonly projectFitmentRubricService?: ProjectFitmentRubricService,
  ) {
    this.sources = new Map(
      [
        linkedinSource,
        harvestSource,
        brightDataSource,
        serpSource,
        webLlmSource,
      ]
        .filter(isDefined)
        .map((source) => [source.key, source]),
    );
  }

  private readonly sources: Map<string, SourcingSource>;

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

      // Judged against the brief like run_sourcing_query, so a search run by
      // tool name reports the same quality numbers
      const events = await this.sourcingLedgerService.read(
        context.workspaceId,
        projectId,
      );
      const brief = latestBriefForThread(events, context.threadId);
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
            spec: resolveSourcingSpec(brief),
            request: brief.briefText ?? brief.who,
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

  // One query, end to end: guard, repeat check, budget, the source's pages up
  // to `want`, dedupe (batch, tab, CRM), snapshot judge, tab, ledger, spend,
  // and a summary with the next step. Rows never go back to the model.
  async runQuery(
    input: RunSourcingQueryInput,
  ): Promise<Record<string, unknown>> {
    const { context } = input;
    const resumed = isNonEmptyString(input.cursor)
      ? decodeSourcingCursor(input.cursor)
      : undefined;

    if (isNonEmptyString(input.cursor) && resumed === undefined) {
      return {
        error:
          'cursor is not one this tool returned. Pass the cursor from the previous result unchanged, or run a new query.',
      };
    }

    const sourceKey = resumed?.source ?? input.source ?? '';
    const entity = resumed?.entity ?? input.entity;
    const variant = resumed?.variant ?? input.variant;
    const query = resumed?.query ?? input.query ?? {};
    const source = this.sources.get(sourceKey);

    if (!isDefined(source)) {
      return {
        error: `Unknown source "${sourceKey}". Available: ${[...this.sources.keys()].join(', ')}.`,
      };
    }

    if (entity !== 'people' && entity !== 'company') {
      return { error: 'entity must be "people" or "company".' };
    }

    const projectId = context.projectId ?? '';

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
    const brief = latestBriefForThread(events, context.threadId);
    const spec = isDefined(brief) ? resolveSourcingSpec(brief) : undefined;
    const refusal = sourceRefusalForKey(sourceKey, brief?.sources);

    if (isDefined(refusal)) {
      return { error: refusal };
    }

    const fingerprint = fingerprintQuery(
      sourceKey,
      JSON.stringify({
        entity,
        variant,
        query,
        pageToken: resumed?.pageToken,
      }),
    );
    const earlier = events
      .filter(isSearchEvent)
      .find((event) => event.fingerprint === fingerprint);

    if (isDefined(earlier)) {
      return this.repeatResult(
        earlier,
        events,
        spec,
        brief?.target ?? null,
        context.threadId,
      );
    }

    const costPerRecord = SOURCING_COST_PER_RECORD_USD[sourceKey] ?? 0;
    const requestedWant = Math.min(
      Math.max(1, Math.floor(input.want ?? DEFAULT_WANT)),
      MAX_WANT,
    );
    // maxUsd caps the call by lowering how many rows it asks for
    const want =
      costPerRecord > 0 && input.maxUsd !== undefined
        ? Math.min(requestedWant, Math.floor(input.maxUsd / costPerRecord))
        : requestedWant;

    if (want < 1) {
      return {
        error: `maxUsd $${input.maxUsd} does not cover one ${sourceKey} record ($${costPerRecord}).`,
      };
    }

    if (
      SOURCING_PAID_SOURCE_KEYS.has(sourceKey) &&
      isDefined(this.sourcingBudgetService)
    ) {
      const budget = await this.sourcingBudgetService.check({
        workspaceId,
        projectId,
        estimatedUsd: want * costPerRecord,
        tool: `run_sourcing_query (${sourceKey})`,
      });

      if (!budget.allowed) {
        return { error: budget.message, spend: budget.status };
      }
    }

    let fetched: Awaited<ReturnType<SourcingService['fetchPages']>>;

    try {
      fetched = await this.fetchPages(source, {
        entity,
        variant,
        query,
        pageToken: resumed?.pageToken,
        want,
        context: {
          workspaceId,
          workspaceMemberId: context.workspaceMemberId,
          userId: context.userId,
          projectId,
        },
      });
    } catch (error) {
      if (error instanceof SourcingQueryRefusedError) {
        return { error: error.message, refused: true };
      }

      throw error;
    }

    const maxRows = SOURCING_MAX_ROWS_PER_QUERY[sourceKey];
    const fetchedForQuery =
      (resumed?.fetchedSoFar ?? 0) + fetched.normalized.rows.length;
    const capped =
      fetched.providerTotal !== null &&
      maxRows !== undefined &&
      fetched.providerTotal > maxRows;
    const exhausted = fetched.nextPageToken === undefined;
    const reachable =
      fetched.providerTotal === null
        ? null
        : Math.min(fetched.providerTotal, maxRows ?? fetched.providerTotal);

    const queryId = v4();
    const { result, event } = await this.recordRows(
      `${sourceKey}${fetched.variant !== undefined ? `:${fetched.variant}` : ''}`,
      fetched.normalized,
      {},
      { workspaceId, projectId, threadId: context.threadId },
      {
        judge: true,
        spec,
        request: brief?.briefText ?? brief?.who,
        queryId,
        fingerprint,
        providerTotal: fetched.providerTotal,
        exhausted,
        capped,
      },
    );

    const progress = this.progressOf(
      [...events, event],
      spec,
      brief?.target ?? null,
      context.threadId,
    );
    const judged = event.judged ?? { pass: 0, unknown: 0, fail: 0 };
    const spend = isDefined(this.sourcingBudgetService)
      ? await this.sourcingBudgetService
          .getStatus(workspaceId, projectId)
          .catch(() => undefined)
      : undefined;

    return {
      ...result,
      queryId,
      ...(fetched.variant !== undefined && { variant: fetched.variant }),
      ...(isNonEmptyString(input.rationale) && { rationale: input.rationale }),
      providerTotal: fetched.providerTotal,
      fetchableRemaining:
        reachable === null || exhausted
          ? exhausted
            ? 0
            : null
          : Math.max(reachable - fetchedForQuery, 0),
      ...(capped && { capped: true }),
      ...(fetched.ignoredParameters.length > 0 && {
        ignoredParameters: fetched.ignoredParameters,
      }),
      ...(fetched.nextPageToken !== undefined && {
        cursor: encodeSourcingCursor({
          source: sourceKey,
          entity,
          ...(fetched.variant !== undefined && { variant: fetched.variant }),
          query,
          pageToken: fetched.nextPageToken,
          fetchedSoFar: fetchedForQuery,
        }),
      }),
      progress,
      ...(isDefined(spend) && { spend }),
      advice: buildSourcingAdvice({
        returned: event.fetched,
        newRows: event.newUnique,
        judged,
        exhausted,
        capped,
        remainingToTarget: progress.remainingToTarget,
      }),
    };
  }

  // Follows the source's pages until `want` rows arrive, the query has no
  // next page, or a page comes back empty
  private async fetchPages(
    source: SourcingSource,
    request: Omit<SourcingSourcePageRequest, 'limit'> & { want: number },
  ): Promise<{
    normalized: NormalizedToolOutput;
    providerTotal: number | null;
    nextPageToken?: string | number;
    variant?: string;
    ignoredParameters: string[];
  }> {
    const { want, ...pageRequest } = request;
    const rows: OutreachRow[] = [];
    const ignored = new Set<string>();
    let pageToken = pageRequest.pageToken;
    let variant = pageRequest.variant;
    let providerTotal: number | null = null;
    let costUsd = 0;
    let first: NormalizedToolOutput | undefined;

    for (let page = 0; page < MAX_PAGES_PER_CALL; page += 1) {
      const result = await source.fetchPage({
        ...pageRequest,
        variant,
        pageToken,
        limit: want - rows.length,
      });

      first ??= result.normalized;
      rows.push(...result.normalized.rows);
      costUsd += result.costUsd;
      providerTotal ??= result.providerTotal;
      variant = result.variant ?? variant;
      pageToken = result.nextPageToken;
      result.ignoredParameters?.forEach((parameter) => ignored.add(parameter));

      if (
        pageToken === undefined ||
        result.normalized.rows.length === 0 ||
        rows.length >= want
      ) {
        break;
      }
    }

    const base = first as NormalizedToolOutput;

    return {
      normalized: {
        ...base,
        rows,
        label:
          base.label ||
          pageRequest.query.keywords ||
          pageRequest.query.text ||
          pageRequest.query.url ||
          JSON.stringify(pageRequest.query.filters ?? {}),
        spentUsd: Math.round(costUsd * 1000) / 1000,
      },
      providerTotal,
      ...(pageToken !== undefined && { nextPageToken: pageToken }),
      ...(variant !== undefined && { variant }),
      ignoredParameters: [...ignored],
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
    const verdicts =
      options.judge && isDefined(options.spec)
        ? await this.judgeRows(normalized, uniqueRows, options)
        : new Map<string, JudgementOutcome>();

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

    const stamped = rows.map((row) => this.stampRow(row, crmKeys, verdicts));
    const tab = await this.writeSearchRowsToProjectTabService.write({
      projectId,
      entity: normalized.entity,
      rows: stamped,
      context: { workspaceId, threadId: context.threadId },
    });

    const judged = countVerdicts(uniqueRows, verdicts);
    const createdKeys = new Set(tab.createdRowIds);
    const qualifiedNew = uniqueRows.filter(
      (row) =>
        createdKeys.has(row.key) && verdicts.get(row.key)?.outcome === 'pass',
    ).length;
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
    const qualified = events
      .filter(isSearchEvent)
      .filter((event) => threadId === undefined || event.threadId === threadId)
      .reduce((sum, event) => sum + (event.qualifiedNew ?? 0), 0);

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

  private async judgeRows(
    normalized: NormalizedToolOutput,
    rows: OutreachRow[],
    options: RecordRowsOptions,
  ): Promise<Map<string, JudgementOutcome>> {
    if (!isDefined(this.sourcingJudgeService) || !options.spec) {
      return new Map();
    }

    return this.sourcingJudgeService.judgeRows({
      entity: normalized.entity,
      rows,
      spec: options.spec,
      ...(options.request !== undefined && { request: options.request }),
    });
  }

  // The tab keeps the verdict and the CRM match on the row, in the keys the
  // funnel and the export_or_dedupe_project_tab dedupe already read. The score
  // is stored 0..100, the same scale the AI column writes, so a sort or a
  // shortlist ranks both kinds of row together.
  private stampRow(
    row: OutreachRow,
    crmKeys: Set<string>,
    verdicts: Map<string, JudgementOutcome>,
  ): OutreachRow {
    const verdict = verdicts.get(row.key);
    const inCrm = crmKeys.has(row.key);

    if (!isDefined(verdict) && !inCrm) {
      return row;
    }

    return {
      ...row,
      otherFields: {
        ...(row.otherFields ?? {}),
        ...(inCrm && { inCrm: true }),
        ...(isDefined(verdict) && {
          ...buildFitmentKeys({
            result: verdict,
            stage: 'snapshot',
            reason: verdict.reason,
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
