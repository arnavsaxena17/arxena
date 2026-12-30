import { Injectable, Logger, Optional } from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';

import { randomUUID } from 'crypto';

import { isDefined } from 'twenty-shared/utils';

import { InjectCacheStorage } from 'src/engine/core-modules/cache-storage/decorators/cache-storage.decorator';
import { CacheStorageService } from 'src/engine/core-modules/cache-storage/services/cache-storage.service';
import { CacheStorageNamespace } from 'src/engine/core-modules/cache-storage/types/cache-storage-namespace.enum';
import { employerFactsModel } from 'src/engine/core-modules/judge/ai-filter-engine/employer-facts.util';
import { isWebSearchModel } from 'src/engine/core-modules/llm-chat-model/utils/open-router.util';
import { InjectMessageQueue } from 'src/engine/core-modules/message-queue/decorators/message-queue.decorator';
import { MessageQueue } from 'src/engine/core-modules/message-queue/message-queue.constants';
import { MessageQueueService } from 'src/engine/core-modules/message-queue/services/message-queue.service';
import { MeteredLlmService } from 'src/engine/core-modules/metered-llm/metered-llm.service';
import {
  type OutreachAiColumnFilter,
  type OutreachAiColumnRowResult,
  type OutreachAiColumnUsage,
  OutreachAiColumnService,
  companyGroupKey,
  humanizeKey,
  shouldGroupByCompany,
} from 'src/engine/core-modules/outreach-command/services/outreach-ai-column.service';
import { type OutreachSampleMessageInclude } from 'src/engine/core-modules/outreach-command/types/outreach-sample-message.types';
import {
  matchesTableFilter,
  OutreachTableViewService,
  readCellText,
} from 'src/engine/core-modules/outreach-command/services/outreach-table-view.service';
import { ChatTabWritesService } from 'src/engine/core-modules/outreach-command/services/chat-tab-writes.service';
import { SourcingLedgerService } from 'src/engine/core-modules/outreach-command/services/sourcing-ledger.service';
import {
  CHUNKED_RUN_TERMINAL_STATUSES,
  type ChunkedRunStatus,
  isChunkedRunStalled,
  waitForChunkedRun,
} from 'src/engine/core-modules/outreach-command/utils/chunked-run.util';
import { computeSourcingFunnel } from 'src/engine/core-modules/outreach-command/utils/sourcing-ledger.util';
import { OutreachCacheRealtimeService } from 'src/engine/core-modules/outreach-command/services/outreach-cache-realtime.service';
import {
  type OutreachTabRow,
  OutreachTabService,
} from 'src/engine/core-modules/outreach-command/services/outreach-tab.service';
import {
  OUTREACH_JUDGE_RUNNER,
  type OutreachJudgeChunkInput,
  type OutreachJudgeRunner,
} from 'src/engine/core-modules/outreach-command/types/outreach-judge-runner.types';
import { type AiColumnRowScope } from 'src/engine/core-modules/outreach-command/types/ai-column-row-scope.type';
import {
  isAiColumnFailed,
  isAiColumnFilled,
  isPassedRow,
  NO_PASSED_ROWS_MESSAGE,
} from 'src/engine/core-modules/outreach-command/utils/ai-column-filled.util';
import {
  type AiColumnCourse,
  decideAiColumnCourse,
} from 'src/engine/core-modules/outreach-command/utils/decide-ai-column-course.util';
import { type OutreachTableTab } from 'src/engine/core-modules/outreach-command/utils/outreach-cache-realtime.constants';
import { ProjectFitmentRubricService } from 'src/engine/core-modules/recruiter-agent/services/project-fitment-rubric.service';
import { DecisionsService } from 'src/engine/metadata-modules/ai/ai-decisions/services/decisions.service';

export const OUTREACH_AI_COLUMN_CHUNK_JOB_NAME =
  'ProcessOutreachAiColumnChunkJob';

export type OutreachAiColumnChunkJobData = {
  runId: string;
};

export type OutreachAiColumnRunStatus = ChunkedRunStatus;

type RunState = {
  runId: string;
  workspaceId: string;
  projectId: string;
  tab: OutreachTableTab;
  previewId: string;
  filter: OutreachAiColumnFilter;
  status: OutreachAiColumnRunStatus;
  total: number;
  done: number;
  answered: number;
  failed: number;
  // Row ids still to evaluate, grouped so rows that share one web lookup
  // (same employer) always land in the same chunk.
  units: string[][];
  unitCursor: number;
  // Rows already answered by the preview: written with the first chunk.
  precomputedIds: string[];
  failures: Array<{ id: string; name: string; error?: string }>;
  usage: OutreachAiColumnUsage | null;
  written: { ephemeralUpdated: number; crmUpdated: number };
  cancelRequested: boolean;
  // Set for a judge run: rows go through the sourcing judge (decision-model
  // screen, then the judge model) instead of the AI filter engine
  judge?: Omit<
    OutreachJudgeChunkInput,
    'workspaceId' | 'projectId' | 'rowIds'
  > & {
    newlyPassed: number;
    lostPass: number;
    newlyPassedPeople?: string[];
  };
  error?: string;
  // What happened when the run changed model partway
  note?: string;
  startedAt: string;
  // Last time a chunk finished; a run that stops moving is stalled
  updatedAt?: string;
  finishedAt?: string;
};

type RowSnapshot = Record<string, OutreachTabRow>;

// CacheStorageService takes milliseconds.
const RUN_TTL_MS = 24 * 60 * 60 * 1000;
// Rows evaluated per queue job. Small enough that other AI filtering jobs on
// the same queue are never blocked for long, large enough to batch writes.
const UNITS_PER_CHUNK = 20;
// The judge screens most rows out with a cheap model and sends the rest to
// the judge model in parallel batches, so a chunk this size takes well under
// a minute
const JUDGE_ROWS_PER_CHUNK = 100;
const JUDGE_RUN_LABEL = 'Judging';
const MAX_NEW_PASSES_KEPT = 60;
const MAX_FAILURES_REPORTED = 10;
const isStalled = (state: RunState): boolean => isChunkedRunStalled(state);

const isQuotaError = (message: string | undefined): boolean =>
  /credit_balance_exhausted|insufficient_quota|credits are exhausted/i.test(
    message ?? '',
  );

@Injectable()
export class OutreachAiColumnRunService {
  private readonly logger = new Logger(OutreachAiColumnRunService.name);

  constructor(
    @InjectCacheStorage(CacheStorageNamespace.EngineOutreachCommand)
    private readonly cache: CacheStorageService,
    @InjectMessageQueue(MessageQueue.aiFilteringQueue)
    private readonly messageQueueService: MessageQueueService,
    private readonly outreachAiColumnService: OutreachAiColumnService,
    private readonly outreachTabService: OutreachTabService,
    private readonly outreachCacheRealtimeService: OutreachCacheRealtimeService,
    private readonly outreachTableViewService: OutreachTableViewService,
    @Optional()
    private readonly sourcingLedgerService?: SourcingLedgerService,
    @Optional()
    private readonly chatTabWritesService?: ChatTabWritesService,
    // RecruiterAgentModule is @Global, so this needs no import here
    @Optional()
    private readonly projectFitmentRubricService?: ProjectFitmentRubricService,
    @Optional()
    private readonly moduleRef?: ModuleRef,
    @Optional()
    private readonly meteredLlmService?: MeteredLlmService,
    @Optional()
    private readonly decisionsService?: DecisionsService,
  ) {}

  // Judges the selected people in the background, chunk by chunk, with the
  // same progress bar and Stop as an AI column
  async startJudgeForSelection({
    workspaceId,
    projectId,
    rowIds,
    ...judge
  }: OutreachJudgeChunkInput): Promise<RunState> {
    if (rowIds.length === 0) {
      throw new Error('Select at least one person');
    }

    await this.releaseOrRefuseActiveRun(workspaceId, projectId);

    const state: RunState = {
      runId: randomUUID(),
      workspaceId,
      projectId,
      tab: 'people',
      previewId: '',
      filter: {
        name: JUDGE_RUN_LABEL,
        prompt: '',
        selectedModel: '',
        fields: [],
        selectedMetadataFields: [],
      },
      status: 'queued',
      total: rowIds.length,
      done: 0,
      answered: 0,
      failed: 0,
      units: rowIds.map((id) => [id]),
      unitCursor: 0,
      precomputedIds: [],
      failures: [],
      usage: null,
      written: { ephemeralUpdated: 0, crmUpdated: 0 },
      cancelRequested: false,
      judge: { ...judge, newlyPassed: 0, lostPass: 0 },
      startedAt: new Date().toISOString(),
    };

    // The judge reads the rows itself; the run keeps no snapshot of them
    await this.cache.set(this.rowsKey(state.runId), {}, RUN_TTL_MS);
    await this.cache.set(
      this.activeKey(workspaceId, projectId),
      state.runId,
      RUN_TTL_MS,
    );
    await this.saveAndEmit(state);
    await this.enqueueChunk(state.runId);

    return state;
  }

  async startSampleLinkedinMessageForSelection({
    workspaceId,
    projectId,
    rowIds,
    include,
  }: {
    workspaceId: string;
    projectId: string;
    rowIds: string[];
    include?: OutreachSampleMessageInclude;
  }): Promise<RunState> {
    if (rowIds.length === 0) {
      throw new Error('Select at least one person');
    }

    const previewId =
      await this.outreachAiColumnService.createSampleMessagePreview({
        workspaceId,
        projectId,
        include,
      });

    return this.startRun({
      workspaceId,
      projectId,
      tab: 'people',
      previewId,
      rerunAll: true,
      rowIds,
    });
  }

  async startRun({
    workspaceId,
    projectId,
    tab,
    previewId,
    rerunAll,
    onlyViewMatches,
    rowLimit,
    rowIds,
    rowScope,
    threadId,
  }: {
    workspaceId: string;
    projectId: string;
    tab: OutreachTableTab;
    previewId: string;
    rerunAll?: boolean;
    onlyViewMatches?: boolean;
    rowLimit?: number;
    rowIds?: string[];
    rowScope?: AiColumnRowScope;
    threadId?: string;
  }): Promise<RunState> {
    const preview =
      await this.outreachAiColumnService.getPreviewState(previewId);

    if (
      !isDefined(preview) ||
      preview.workspaceId !== workspaceId ||
      preview.projectId !== projectId ||
      preview.tab !== tab
    ) {
      throw new Error(
        'Preview not found or expired. Call preview_ai_column again before running.',
      );
    }

    await this.releaseOrRefuseActiveRun(workspaceId, projectId);

    const rows = await this.outreachTabService.getAll({
      workspaceId,
      projectId,
      tab,
    });
    // Rows outside the applied view stay untouched and unpaid for.
    const view =
      onlyViewMatches === true
        ? await this.outreachTableViewService.get({
            workspaceId,
            projectId,
            tab,
          })
        : null;
    const viewMatched = isDefined(view)
      ? rows.filter((row) =>
          view.filters.every((filter) =>
            matchesTableFilter(readCellText(row, filter.columnId), filter),
          ),
        )
      : rows;
    const scopedRowIds = await this.resolveScopedRowIds({
      threadId,
      projectId,
      tab,
      // Without its own row ids a run covers only what the preview priced
      rowIds: isDefined(rowIds) && rowIds.length > 0 ? rowIds : preview.rowIds,
      rowScope,
    });
    const rowIdSet =
      isDefined(scopedRowIds) && scopedRowIds.length > 0
        ? new Set(scopedRowIds)
        : null;
    const passedOnly = rowScope === 'passed';
    const selectionMatched = viewMatched.filter(
      (row) =>
        (!isDefined(rowIdSet) || rowIdSet.has(row.id)) &&
        (!passedOnly || isPassedRow(row)),
    );

    if (passedOnly && selectionMatched.length === 0) {
      throw new Error(NO_PASSED_ROWS_MESSAGE);
    }

    if (isDefined(rowIdSet) && selectionMatched.length === 0) {
      throw new Error(
        rowScope === 'chat_upserts'
          ? "No rows from this chat's upserts are on this project tab. Search or upsert first, or use rowScope unfilled."
          : 'None of the selected people are in this project list',
      );
    }

    const columnKeys = preview.filter.fields.map((field) => field.name);
    // "ok" with an empty value means "no credible answer": already answered,
    // so a retry does not pay for it again. Failed rows have no "ok" marker.
    const isFilled = (row: OutreachTabRow): boolean =>
      isAiColumnFilled(row, columnKeys);
    // Skip filled first (unless rerunAll / rowScope all), then apply rowLimit
    // — first N unfilled of the view-/selection-filtered tab.
    const includeFilled = rerunAll === true || rowScope === 'all';
    const candidates = includeFilled
      ? selectionMatched
      : selectionMatched
          .filter((row) => !isFilled(row))
          // Rows that failed before go last, or they fill every limited run
          .sort(
            (left, right) =>
              Number(isAiColumnFailed(left, columnKeys)) -
              Number(isAiColumnFailed(right, columnKeys)),
          );
    const all =
      isDefined(rowLimit) && rowLimit > 0
        ? candidates.slice(0, rowLimit)
        : candidates;
    const filledIds = new Set<string>();
    const precomputedIds = all
      .filter((row) => isDefined(preview.previewedRows[row.id]))
      .map((row) => row.id);
    const precomputed = new Set(precomputedIds);
    const pending = all.filter((row) => !precomputed.has(row.id));
    const units = this.buildUnits(pending, tab, preview.filter);
    const state: RunState = {
      runId: randomUUID(),
      workspaceId,
      projectId,
      tab,
      previewId,
      filter: preview.filter,
      status: 'queued',
      total: all.length,
      done: 0,
      answered: 0,
      failed: 0,
      units,
      unitCursor: 0,
      precomputedIds,
      failures: [],
      usage: null,
      written: { ephemeralUpdated: 0, crmUpdated: 0 },
      cancelRequested: false,
      startedAt: new Date().toISOString(),
    };
    const snapshot: RowSnapshot = {};

    for (const row of all) {
      if (!filledIds.has(row.id)) {
        snapshot[row.id] = { ...row, otherFields: {} };
      }
    }

    await this.cache.set(this.rowsKey(state.runId), snapshot, RUN_TTL_MS);
    await this.cache.set(
      this.activeKey(workspaceId, projectId),
      state.runId,
      RUN_TTL_MS,
    );

    if (units.length === 0 && precomputedIds.length === 0) {
      return this.finish(state, 'completed');
    }

    await this.saveAndEmit(state);
    await this.enqueueChunk(state.runId);

    return state;
  }

  // One run per project at a time: a stalled one is ended, a live one refuses
  // the new run
  private async releaseOrRefuseActiveRun(
    workspaceId: string,
    projectId: string,
  ): Promise<void> {
    const activeRunId = await this.cache.get<string>(
      this.activeKey(workspaceId, projectId),
    );
    const activeRun = isDefined(activeRunId)
      ? await this.getRun(activeRunId)
      : undefined;

    if (isDefined(activeRun) && isStalled(activeRun)) {
      await this.finish(
        activeRun,
        'failed',
        'Stalled: the background job stopped (the worker probably restarted). A new run replaced it.',
      );
    } else if (
      isDefined(activeRun) &&
      !CHUNKED_RUN_TERMINAL_STATUSES.includes(activeRun.status)
    ) {
      throw new Error(
        `A column ("${activeRun.filter.name}") is already running for this project (${activeRun.done}/${activeRun.total}). Wait for it to finish or cancel it first.`,
      );
    }
  }

  async processChunk(runId: string): Promise<void> {
    const state = await this.getRun(runId);

    if (
      !isDefined(state) ||
      CHUNKED_RUN_TERMINAL_STATUSES.includes(state.status)
    ) {
      return;
    }

    if (state.cancelRequested) {
      await this.finish(state, 'cancelled');

      return;
    }

    const snapshot = await this.cache.get<RowSnapshot>(this.rowsKey(runId));

    if (!isDefined(snapshot)) {
      await this.finish(
        state,
        'failed',
        'Run data expired. Start the column again.',
      );

      return;
    }

    state.status = 'running';

    try {
      await this.processChunkOrThrow(state, snapshot);
    } catch (error) {
      // A failing chunk must end the run visibly, not leave it "running" and
      // block the project; the filled rows are kept.
      await this.finish(
        state,
        'failed',
        error instanceof Error ? error.message : String(error),
      );
    }
  }

  private async processChunkOrThrow(
    state: RunState,
    snapshot: RowSnapshot,
  ): Promise<void> {
    if (isDefined(state.judge)) {
      return this.processJudgeChunk(state, state.judge);
    }

    const runId = state.runId;
    const chunkUnits = state.units.slice(
      state.unitCursor,
      state.unitCursor + UNITS_PER_CHUNK,
    );
    const evaluateRows = chunkUnits
      .flat()
      .map((id) => snapshot[id])
      .filter(isDefined);
    const results: OutreachAiColumnRowResult[] = [];

    if (state.unitCursor === 0) {
      const preview = await this.outreachAiColumnService.getPreviewState(
        state.previewId,
      );

      for (const id of state.precomputedIds) {
        const previewed = preview?.previewedRows[id];

        if (isDefined(previewed)) {
          results.push(previewed);
        }
      }
    }

    if (evaluateRows.length > 0) {
      const evaluated = await this.outreachAiColumnService.evaluateRows(
        evaluateRows,
        state.tab,
        state.filter,
        state.workspaceId,
      );

      results.push(...evaluated.results);
      state.usage = this.mergeUsage(state.usage, evaluated.usage);
    }

    const written = await this.outreachTabService.writeOtherFields({
      workspaceId: state.workspaceId,
      projectId: state.projectId,
      tab: state.tab,
      valuesByRowId: this.buildValues(state, results),
    });

    state.written = {
      ephemeralUpdated:
        state.written.ephemeralUpdated + written.ephemeralUpdated,
      crmUpdated: state.written.crmUpdated + written.crmUpdated,
    };

    const answered = results.filter((result) => result.status === 'answered');
    const failed = results.filter((result) => result.status === 'failed');

    state.done += results.length;
    state.answered += answered.length;
    state.failed += failed.length;
    state.unitCursor += chunkUnits.length;

    for (const result of failed) {
      state.failures.push({
        id: result.id,
        name: result.name,
        error: result.error,
      });
    }

    // Out of credits: every further row would fail the same way.
    if (
      answered.length === 0 &&
      failed.length > 0 &&
      failed.every((result) => isQuotaError(result.error))
    ) {
      await this.finish(state, 'failed', failed[0].error);

      return;
    }

    this.outreachCacheRealtimeService.notifyProjectCacheUpdated(
      state.projectId,
      'journey',
    );

    const course =
      failed.length > 0
        ? await this.decideCourse(state, answered.length, failed.length)
        : 'continue';

    if (await this.keepStopped(state)) {
      return;
    }

    if (course === 'stop') {
      await this.finish(
        state,
        'failed',
        `${state.failed} of ${state.done} rows got no answer from ${state.filter.selectedModel} (last error: ${failed[failed.length - 1].error ?? 'none given'}). Running it again would fail the same way: take another approach.`,
      );

      return;
    }

    if (course === 'change_model') {
      this.changeModel(state);
    }

    if (state.unitCursor >= state.units.length) {
      await this.finish(state, 'completed');

      return;
    }

    await this.saveAndEmit(state);
    await this.enqueueChunk(runId);
  }

  private async decideCourse(
    state: RunState,
    chunkAnswered: number,
    chunkFailed: number,
  ): Promise<AiColumnCourse> {
    const { meteredLlmService, decisionsService } = this;

    if (
      !isDefined(meteredLlmService) ||
      decisionsService?.isConfigured() !== true
    ) {
      return 'continue';
    }

    const alternativeModel = employerFactsModel();

    try {
      const course = await decideAiColumnCourse({
        evaluate: (request) =>
          meteredLlmService.evaluateDecision(
            { workspaceId: state.workspaceId, feature: 'AI_FILTERING' },
            decisionsService,
            request,
          ),
        // Drafted messages do not use the column's model
        alternativeModel:
          isDefined(state.filter.sampleMessage) ||
          state.filter.selectedModel === alternativeModel
            ? undefined
            : alternativeModel,
        facts: {
          task: state.filter.prompt,
          model: state.filter.selectedModel,
          searchesTheWeb: isWebSearchModel(state.filter.selectedModel),
          lastChunk: { answered: chunkAnswered, failed: chunkFailed },
          runSoFar: {
            answered: state.answered,
            failed: state.failed,
            total: state.total,
          },
          recentErrors: [
            ...new Set(
              state.failures
                .slice(-chunkFailed)
                .map((failure) => failure.error ?? 'no reason given'),
            ),
          ].slice(0, 5),
        },
      });

      this.logger.log(
        `AI column run ${state.runId} course=${course} model=${state.filter.selectedModel} chunk answered=${chunkAnswered} failed=${chunkFailed}`,
      );

      return course;
    } catch (error) {
      this.logger.warn(
        `AI column run ${state.runId}: no decision on its course, carrying on: ${error instanceof Error ? error.message : String(error)}`,
      );

      return 'continue';
    }
  }

  // The failed rows are asked again, after the ones still waiting
  private changeModel(state: RunState): void {
    const previousModel = state.filter.selectedModel;
    const model = employerFactsModel();

    state.note = `Changed from ${previousModel} to ${model} after ${state.failed} of ${state.done} rows got no answer. For more rows, preview with selectedModel "${model}" instead of reusing this previewId.`;
    state.filter = {
      ...state.filter,
      selectedModel: model,
      prompt: isWebSearchModel(previousModel)
        ? `${state.filter.prompt}\n\nNo web search is available. Answer from the record and what you know about the company. Say unknown, or leave a number empty, rather than guess.`
        : state.filter.prompt,
    };
    state.units.push(...state.failures.map(({ id }) => [id]));
    state.done -= state.failures.length;
    state.failed -= state.failures.length;
    state.failures = [];
  }

  private async processJudgeChunk(
    state: RunState,
    judge: NonNullable<RunState['judge']>,
  ): Promise<void> {
    const rowIds = state.units
      .slice(state.unitCursor, state.unitCursor + JUDGE_ROWS_PER_CHUNK)
      .flat();
    const runner = this.moduleRef?.get<OutreachJudgeRunner>(
      OUTREACH_JUDGE_RUNNER,
      { strict: false },
    );

    if (!isDefined(runner)) {
      await this.finish(state, 'failed', 'The judge is not available');

      return;
    }

    const {
      newlyPassed: _newlyPassed,
      lostPass: _lostPass,
      newlyPassedPeople: _newlyPassedPeople,
      ...input
    } = judge;
    const result = await runner.judgeChunk({
      ...input,
      workspaceId: state.workspaceId,
      projectId: state.projectId,
      rowIds,
    });

    if (!isDefined(result)) {
      await this.finish(
        state,
        'failed',
        'This project has no requirement to judge against: record a brief first',
      );

      return;
    }

    state.done += rowIds.length;
    state.answered += result.judged;
    state.failed += result.notJudged;
    state.unitCursor += rowIds.length;
    judge.newlyPassed += result.newlyPassed;
    judge.lostPass += result.lostPass;
    judge.newlyPassedPeople = [
      ...(judge.newlyPassedPeople ?? []),
      ...result.newlyPassedPeople,
    ].slice(0, MAX_NEW_PASSES_KEPT);

    this.outreachCacheRealtimeService.notifyProjectCacheUpdated(
      state.projectId,
      'people',
    );

    // A whole chunk with no verdict means the model provider is failing (a
    // key over its limit, say): every further chunk would fail the same way
    if (result.judged === 0 && result.notJudged > 0) {
      await this.finish(
        state,
        'failed',
        'No verdicts in a whole chunk: the model provider is probably failing. Check the server log.',
      );

      return;
    }

    if (await this.keepStopped(state)) {
      return;
    }

    if (state.unitCursor >= state.units.length) {
      await this.finish(state, 'completed');

      return;
    }

    await this.saveAndEmit(state);
    await this.enqueueChunk(state.runId);
  }

  // Stop finishes the stored run while a chunk is still working, and the
  // chunk's own copy still says running: saving it would undo the stop and
  // queue the next chunk. Keep the stop, adding what this chunk wrote.
  private async keepStopped(state: RunState): Promise<boolean> {
    const stored = await this.getRun(state.runId);

    if (stored?.status !== 'cancelled') {
      return false;
    }

    state.status = 'cancelled';
    state.finishedAt = stored.finishedAt;
    await this.saveAndEmit(state);
    this.logger.log(
      `AI column run ${state.runId} stopped after its chunk: answered=${state.answered} failed=${state.failed} total=${state.total}`,
    );

    return true;
  }

  // The project's queued or running run, if any
  async getActiveRun(
    workspaceId: string,
    projectId: string,
  ): Promise<RunState | undefined> {
    const runId = await this.cache.get<string>(
      this.activeKey(workspaceId, projectId),
    );
    const run = isDefined(runId) ? await this.getRun(runId) : undefined;

    return isDefined(run) && !CHUNKED_RUN_TERMINAL_STATUSES.includes(run.status)
      ? run
      : undefined;
  }

  async getRun(runId: string): Promise<RunState | undefined> {
    return this.cache.get<RunState>(this.runKey(runId));
  }

  async cancelRun(runId: string): Promise<RunState | undefined> {
    const state = await this.getRun(runId);

    if (
      !isDefined(state) ||
      CHUNKED_RUN_TERMINAL_STATUSES.includes(state.status)
    ) {
      return state;
    }

    // Always finish now: a stalled worker never reads cancelRequested, and the
    // UI Stop button is meant to unblock the project immediately. Rows already
    // written by earlier chunks stay.
    return this.finish(state, 'cancelled');
  }

  async cancelActiveRunForProject({
    workspaceId,
    projectId,
    runId,
  }: {
    workspaceId: string;
    projectId: string;
    runId?: string;
  }): Promise<RunState | undefined> {
    const activeRunId =
      runId ??
      (await this.cache.get<string>(this.activeKey(workspaceId, projectId)));

    if (!isDefined(activeRunId)) {
      return undefined;
    }

    return this.cancelRun(activeRunId);
  }

  async waitForRun(runId: string, maxWaitMs: number): Promise<RunState> {
    const state = await waitForChunkedRun(() => this.getRun(runId), maxWaitMs);

    if (!isDefined(state)) {
      throw new Error('Run not found or expired.');
    }

    return state;
  }

  summarize(state: RunState) {
    return {
      runId: state.runId,
      status: state.status,
      stalled: isStalled(state),
      label: state.filter.name,
      total: state.total,
      done: state.done,
      answered: state.answered,
      failed: state.failed,
      columnKeys: state.filter.fields.map((field) => field.name),
      written: state.written,
      usage: state.usage,
      failures: state.failures.slice(0, MAX_FAILURES_REPORTED),
      ...(isDefined(state.note) ? { note: state.note } : {}),
      ...(isDefined(state.judge)
        ? {
            judge: {
              newlyPassed: state.judge.newlyPassed,
              lostPass: state.judge.lostPass,
              newlyPassedPeople: state.judge.newlyPassedPeople ?? [],
            },
          }
        : {}),
      ...(isDefined(state.error) ? { error: state.error } : {}),
    };
  }

  private buildUnits(
    pending: OutreachTabRow[],
    tab: OutreachTableTab,
    filter: OutreachAiColumnFilter,
  ): string[][] {
    if (!shouldGroupByCompany(tab, filter)) {
      return pending.map((row) => [row.id]);
    }

    const byKey = new Map<string, string[]>();

    for (const row of pending) {
      const key = companyGroupKey(row);

      byKey.set(key, [...(byKey.get(key) ?? []), row.id]);
    }

    return [...byKey.values()];
  }

  // Answered rows get the value plus an "ok" marker; failed rows get only a
  // "failed" marker, so the table can tell failed from unknown and a re-run
  // knows which rows to retry.
  private buildValues(
    state: RunState,
    results: OutreachAiColumnRowResult[],
  ): Map<string, Record<string, unknown>> {
    const ranAt = new Date().toISOString();
    const valuesByRowId = new Map<string, Record<string, unknown>>();

    for (const result of results) {
      const answered = result.status === 'answered';
      const aiColumns = Object.fromEntries(
        state.filter.fields.map((field, index) => [
          field.name,
          {
            label: index === 0 ? state.filter.name : humanizeKey(field.name),
            type: field.type,
            ...(field.type === 'enum' ? { enumValues: field.enumValues } : {}),
            // Marks the rubric's own verdicts, so the next rubric replaces them
            ...(isDefined(state.filter.fitment) &&
            state.filter.fitment.criteria.some(
              (criterion) => criterion.key === field.name,
            )
              ? { fitmentCriterion: true }
              : {}),
            model: state.filter.selectedModel,
            ranAt,
            status: answered ? 'ok' : 'failed',
            ...(!answered && isDefined(result.error)
              ? { error: result.error }
              : {}),
          },
        ]),
      );

      valuesByRowId.set(result.id, {
        aiColumns,
        ...(answered ? result.values : {}),
      });
    }

    return valuesByRowId;
  }

  private mergeUsage(
    current: OutreachAiColumnUsage | null,
    next: OutreachAiColumnUsage,
  ): OutreachAiColumnUsage {
    if (!isDefined(current)) {
      return next;
    }

    return {
      ...next,
      calls: current.calls + next.calls,
      webSearchCalls: current.webSearchCalls + next.webSearchCalls,
      inputTokens: current.inputTokens + next.inputTokens,
      outputTokens: current.outputTokens + next.outputTokens,
      durationMs: current.durationMs + next.durationMs,
      estimatedCostUsd:
        current.estimatedCostUsd === null || next.estimatedCostUsd === null
          ? null
          : Number(
              (current.estimatedCostUsd + next.estimatedCostUsd).toFixed(6),
            ),
    };
  }

  private async finish(
    state: RunState,
    status: OutreachAiColumnRunStatus,
    error?: string,
  ): Promise<RunState> {
    state.status = status;
    state.finishedAt = new Date().toISOString();

    if (isDefined(error)) {
      state.error = error;
    }

    const activeKey = this.activeKey(state.workspaceId, state.projectId);

    if ((await this.cache.get<string>(activeKey)) === state.runId) {
      await this.cache.del(activeKey);
    }

    await this.saveAndEmit(state);

    this.outreachCacheRealtimeService.notifyProjectCacheUpdated(
      state.projectId,
      'journey',
    );
    this.logger.log(
      `AI column run ${state.runId} ${status} answered=${state.answered} failed=${state.failed} total=${state.total}`,
    );
    await this.recordFitmentRun(state);

    return state;
  }

  // A fitment run is a step of the sourcing funnel: record how it came out
  private async recordFitmentRun(state: RunState): Promise<void> {
    const fitment = state.filter.fitment;

    if (!isDefined(fitment)) {
      return;
    }

    // The rubric that scored this list is the one a later CV or conversation
    // re-score must use, so it is copied onto the project before the ledger
    // (a 30-day cache) can expire
    await this.projectFitmentRubricService
      ?.save({
        workspaceId: state.workspaceId,
        projectId: state.projectId,
        criteria: fitment.criteria,
        threshold: fitment.threshold,
      })
      .catch((error: unknown) => {
        this.logger.warn(
          `Could not save the fitment rubric: ${error instanceof Error ? error.message : String(error)}`,
        );
      });

    if (!isDefined(this.sourcingLedgerService)) {
      return;
    }

    try {
      const rows = await this.outreachTabService.getAll({
        workspaceId: state.workspaceId,
        projectId: state.projectId,
        tab: state.tab,
      });
      const { outcomes } = computeSourcingFunnel(rows);
      await this.sourcingLedgerService.append(
        state.workspaceId,
        state.projectId,
        {
          kind: 'score',
          at: new Date().toISOString(),
          stage: fitment.stage,
          column: state.filter.name,
          rows: state.total,
          pass: outcomes.pass,
          unknown: outcomes.unknown,
          fail: outcomes.fail,
          failedRows: state.failed,
          threshold: fitment.threshold,
          costUsd: state.usage?.estimatedCostUsd ?? null,
        },
      );
    } catch (error) {
      this.logger.warn(
        `Could not record the fitment run in the sourcing ledger: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }

  private async saveAndEmit(state: RunState): Promise<void> {
    state.updatedAt = new Date().toISOString();
    await this.cache.set(this.runKey(state.runId), state, RUN_TTL_MS);
    this.outreachCacheRealtimeService.notifyAiColumnProgress(state.projectId, {
      runId: state.runId,
      label: state.filter.name,
      kind: isDefined(state.judge) ? 'judge' : 'column',
      tab: state.tab,
      status: state.status,
      total: state.total,
      done: state.done,
      failed: state.failed,
      ...(isDefined(state.error) ? { error: state.error } : {}),
    });
  }

  private async enqueueChunk(runId: string): Promise<void> {
    await this.messageQueueService.add<OutreachAiColumnChunkJobData>(
      OUTREACH_AI_COLUMN_CHUNK_JOB_NAME,
      { runId },
      { retryLimit: 1 },
    );
  }

  private runKey(runId: string): string {
    return `outreach-ai-column-run:${runId}`;
  }

  private rowsKey(runId: string): string {
    return `outreach-ai-column-run-rows:${runId}`;
  }

  private activeKey(workspaceId: string, projectId: string): string {
    return `outreach-ai-column-active:${workspaceId}:${projectId}`;
  }

  private async resolveScopedRowIds({
    threadId,
    projectId,
    tab,
    rowIds,
    rowScope,
  }: {
    threadId?: string;
    projectId: string;
    tab: OutreachTableTab;
    rowIds?: string[];
    rowScope?: AiColumnRowScope;
  }): Promise<string[] | undefined> {
    if (isDefined(rowIds) && rowIds.length > 0) {
      return rowIds;
    }

    if (rowScope !== 'chat_upserts') {
      return undefined;
    }

    if (!isDefined(this.chatTabWritesService)) {
      throw new Error(
        'rowScope chat_upserts is unavailable. Pass rowIds from the upsert result, or use rowScope unfilled.',
      );
    }

    const cached = await this.chatTabWritesService.read(
      threadId,
      projectId,
      tab,
    );

    if (cached.length === 0) {
      throw new Error(
        'No upserted rows remembered for this chat on this tab. Search or upsert first, pass writtenRowIds as rowIds, or use rowScope unfilled.',
      );
    }

    return cached;
  }
}
