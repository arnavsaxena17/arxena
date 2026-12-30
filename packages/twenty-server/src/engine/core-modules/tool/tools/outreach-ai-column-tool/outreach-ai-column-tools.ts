import { Injectable, Optional } from '@nestjs/common';

import { isDefined } from 'twenty-shared/utils';
import { type z } from 'zod';

import {
  estimateRunCostUsd,
  getAiColumnAutoRunMaxUsd,
  needsCostApproval,
} from 'src/engine/core-modules/outreach-command/utils/ai-column-cost-limit.util';
import { OutreachAiColumnService } from 'src/engine/core-modules/outreach-command/services/outreach-ai-column.service';
import { OutreachAiColumnRunService } from 'src/engine/core-modules/outreach-command/services/outreach-ai-column-run.service';
import { SourcingBudgetService } from 'src/engine/core-modules/outreach-command/services/sourcing-budget.service';
import { SourcingLedgerService } from 'src/engine/core-modules/outreach-command/services/sourcing-ledger.service';
import { latestBriefForThread } from 'src/engine/core-modules/outreach-command/utils/sourcing-ledger.util';
import { OutreachTableViewService } from 'src/engine/core-modules/outreach-command/services/outreach-table-view.service';
import {
  type OutreachTabRow,
  OutreachTabService,
} from 'src/engine/core-modules/outreach-command/services/outreach-tab.service';
import {
  AiColumnRunIdInputZodSchema,
  ApplyOutreachTableViewInputZodSchema,
  GetAiColumnRunStatusInputZodSchema,
  GenerateOutreachTableViewInputZodSchema,
  GetOutreachTabInputZodSchema,
  PreviewOutreachAiColumnInputZodSchema,
  ReadProjectCompaniesInputZodSchema,
  ReadProjectPeopleInputZodSchema,
  RemoveOutreachAiColumnInputZodSchema,
  RunOutreachAiColumnInputZodSchema,
} from 'src/engine/core-modules/tool/tools/outreach-ai-column-tool/outreach-ai-column-tool.schema';
import {
  filterOutreachTabRows,
  findUnknownOutreachTabKeys,
  groupOutreachTabRows,
  normalizeOutreachTabFilters,
  pickOutreachTabFields,
  sortOutreachTabRows,
} from 'src/engine/core-modules/tool/tools/outreach-ai-column-tool/query-outreach-tab-rows.util';
import { isRejectedRow } from 'src/engine/core-modules/outreach-command/utils/sourcing-pool.util';
import { type ToolExecutionContext } from 'src/engine/core-modules/tool/types/tool-execution-context.type';
import { type ToolInput } from 'src/engine/core-modules/tool/types/tool-input.type';
import { type ToolOutput } from 'src/engine/core-modules/tool/types/tool-output.type';
import { type Tool } from 'src/engine/core-modules/tool/types/tool.type';

const errorMessage = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);

const MAX_SUMMARY_VALUES = 30;

const readRowValue = (row: OutreachTabRow, key: string): unknown => {
  const otherValue = row.otherFields[key];

  if (otherValue !== undefined) {
    return otherValue;
  }

  return (row as unknown as Record<string, unknown>)[key];
};

const quantile = (sorted: number[], fraction: number): number =>
  sorted[Math.min(sorted.length - 1, Math.floor(fraction * sorted.length))];

// Counts and distributions over every row, so the agent never has to page
// through the tab just to tally it.
export const summarizeOutreachTabRows = (
  rows: OutreachTabRow[],
  keys: string[],
): Record<string, unknown> =>
  Object.fromEntries(
    keys.map((key) => {
      const values = rows
        .map((row) => readRowValue(row, key))
        .filter(
          (value) =>
            value !== undefined && value !== null && `${value}`.trim() !== '',
        );
      const numbers = values
        .map((value) =>
          typeof value === 'number'
            ? value
            : typeof value === 'string'
              ? Number(value)
              : Number.NaN,
        )
        .filter((value) => Number.isFinite(value));

      if (values.length > 0 && numbers.length === values.length) {
        const sorted = [...numbers].sort((a, b) => a - b);

        return [
          key,
          {
            filled: sorted.length,
            empty: rows.length - sorted.length,
            min: sorted[0],
            p25: quantile(sorted, 0.25),
            median: quantile(sorted, 0.5),
            p75: quantile(sorted, 0.75),
            max: sorted[sorted.length - 1],
          },
        ];
      }

      const counts = new Map<string, number>();

      for (const value of values) {
        counts.set(`${value}`, (counts.get(`${value}`) ?? 0) + 1);
      }

      const ordered = [...counts.entries()].sort((a, b) => b[1] - a[1]);

      return [
        key,
        {
          filled: values.length,
          empty: rows.length - values.length,
          distinctValues: ordered.length,
          counts: Object.fromEntries(ordered.slice(0, MAX_SUMMARY_VALUES)),
        },
      ];
    }),
  );

// One implementation, two names: read_project_people and
// read_project_companies are the same query with the tab fixed, so the agent
// has a verb-named tool per tab instead of one tool with a tab argument.
const buildReadProjectTabDescription = (tab: 'people' | 'companies'): string =>
  `READ a project's ${tab === 'people' ? 'People' : 'Companies'} tab (ephemeral Find rows merged with CRM records tagged to the project) without reading every row. This is the only read tool for "what is on this project": do not use find_many_candidates (raw CRM, no ephemeral rows, no counts) or list_candidates_for_project for it. The tab is fixed to "${tab}"; use ${tab === 'people' ? 'read_project_companies' : 'read_project_people'} for the other one. Returns total, aiColumns (key, label, type, filled — reuse instead of adding a column), rows (id, source, name, title, companyName${tab === 'people' ? ', candConversationStatus, rejectionReason, bookedSlot, stopChat' : ''}, otherFields…), nextCursor and truncated. Keep limit at 10; rows are a sample, never page them to count.
- groupBy (one or two keys): row counts per value or value pair, e.g. ${tab === 'people' ? '["candConversationStatus", "location"]' : '["industry", "employees"]'}. Use it for any "how many by …" question; it returns no rows unless fields is passed.
- filter (apply_table_view filter shape): restrict rows, groupBy and summarize to matching rows, e.g. ${tab === 'people' ? '[{ columnId: "candConversationStatus", kind: "condition", operator: "equals", value: "TALKING" }, { columnId: "location", kind: "condition", operator: "contains", value: "Gujarat" }]' : '[{ columnId: "industry", kind: "condition", operator: "contains", value: "pharma" }, { columnId: "employees", kind: "condition", operator: "greaterThan", value: "500" }]'}. matchCount is the rows that pass.
- fields: return only these keys on each row (plus id) when you need to look at a few rows.
- summarize: value counts (yes/no and labels) or min/quartiles/max (numbers) for choosing a cut-off.
- sort: rank before limit, e.g. { field: ${tab === 'people' ? '"fitmentScore"' : '"employees"'}, order: "desc" }.
- onlyViewMatches: only the rows of the view applied to the table.
${
  tab === 'people'
    ? `- Fitment: otherFields.fitmentOutcome (pass|fail|unknown), fitmentScore (0-100), fitmentReason and fitmentStage (snapshot|profile|cv|conversation). A snapshot score is a guess from a search preview; a conversation score is the screening result. Read fitmentStage before treating a score as final.
`
    : ''
}
Verbs: search_* / find_people_by_company WRITE rows to the tab; this tool READS it; get_sourcing_ledger reports yield (found → deduped → qualified), not rows.`;

@Injectable()
export class GetOutreachTabTool implements Tool {
  description = buildReadProjectTabDescription('people');

  // Widened so the two named subclasses can narrow it to a tab-fixed schema.
  inputSchema: Tool['inputSchema'] = GetOutreachTabInputZodSchema;

  constructor(
    private readonly outreachTabService: OutreachTabService,
    private readonly outreachTableViewService: OutreachTableViewService,
  ) {}

  async execute(
    parameters: ToolInput,
    context: ToolExecutionContext,
  ): Promise<ToolOutput> {
    return this.run(parameters, context);
  }

  // The two named tools fix the tab; the shared body still accepts it so the
  // schema and the REST route keep working unchanged.
  protected async run(
    parameters: ToolInput,
    context: ToolExecutionContext,
    fixedTab?: 'people' | 'companies',
  ): Promise<ToolOutput> {
    const parsed = GetOutreachTabInputZodSchema.safeParse(
      fixedTab === undefined ? parameters : { ...parameters, tab: fixedTab },
    );

    if (!parsed.success) {
      return {
        success: false,
        message: 'Invalid read_project_people input',
        error: parsed.error.message,
      };
    }

    const {
      projectId,
      tab,
      limit,
      cursor,
      summarize,
      onlyViewMatches,
      includeRejected,
      filter,
      fields,
      groupBy,
      sort,
    } = parsed.data;
    const tabRows = await this.outreachTabService.getAll({
      workspaceId: context.workspaceId,
      projectId,
      tab,
    });
    // Rejected rows stay in the pool with their reason; they are hidden unless
    // asked for, like the tab's default view
    const allRows =
      includeRejected === true
        ? tabRows
        : tabRows.filter((row) => !isRejectedRow(row));

    if (allRows.length === 0 && tab === 'companies') {
      return {
        success: false,
        message:
          'This project has no companies (no CRM companies tagged to it, no ephemeral list). If the user is on the People tab, call again with tab "people": questions about their companies are people-tab columns about the employer.',
        error: 'empty_companies_tab',
      };
    }

    const view =
      onlyViewMatches === true
        ? await this.outreachTableViewService.get({
            workspaceId: context.workspaceId,
            projectId,
            tab,
          })
        : null;
    // The schema normalises the shorthand map into the canonical array
    const filters = normalizeOutreachTabFilters(filter ?? []);
    const matchedRows = filterOutreachTabRows(
      filterOutreachTabRows(allRows, view?.filters ?? []),
      filters,
    );
    const isQuery = isDefined(view) || filters.length > 0;
    const offset = Math.max(0, Number.parseInt(cursor ?? '0', 10) || 0);
    // Rank before slicing, so "top N by …" is the first page, not a page hunt
    const orderedRows = isDefined(sort)
      ? sortOutreachTabRows(matchedRows, sort)
      : matchedRows;
    const pageRows = orderedRows.slice(offset, offset + limit);
    const next = offset + pageRows.length;
    // A group count answers the question; rows would only fill the context.
    const includeRows = !isDefined(groupBy) || isDefined(fields);
    const grouped = isDefined(groupBy)
      ? groupOutreachTabRows(matchedRows, groupBy)
      : undefined;
    const summaries =
      isDefined(summarize) && summarize.length > 0
        ? summarizeOutreachTabRows(matchedRows, summarize)
        : undefined;
    const unknownKeys = [
      ...new Set([
        ...findUnknownOutreachTabKeys(allRows, [
          ...filters.map((tableFilter) => tableFilter.columnId),
          ...(groupBy ?? []),
        ]),
        ...findUnknownOutreachTabKeys(allRows, fields ?? [], {
          includeRowProperties: true,
        }),
      ]),
    ];
    const truncated = includeRows && next < matchedRows.length;
    // zod drops options it does not know, so the answer would look like what
    // was asked for
    const ignoredOptions = Object.keys(parameters).filter(
      (key) => !(key in GetOutreachTabInputZodSchema.shape),
    );
    const messageParts = [
      ...(ignoredOptions.length > 0
        ? [
            `Ignored unknown option(s) ${ignoredOptions.join(', ')}: the options are ${Object.keys(ReadProjectPeopleInputZodSchema.shape).join(', ')}.`,
          ]
        : []),
      includeRows
        ? `Returned ${pageRows.length} of ${matchedRows.length} ${isQuery ? 'matching ' : ''}${tab} row(s)${isQuery ? ` (tab total ${allRows.length})` : ''}.${tabRows.length > allRows.length ? ` ${tabRows.length - allRows.length} rejected row(s) are hidden (pass includeRejected to see them); the tab holds ${tabRows.length} rows in all.` : ''}`
        : `Counted ${matchedRows.length} of ${allRows.length} ${tab} row(s).`,
      ...(truncated
        ? [
            'The rows are a sample: use groupBy or summarize to count the rest, never page to tally.',
          ]
        : []),
      ...(isDefined(grouped)
        ? [
            `${grouped.distinctGroups} group(s)${grouped.otherGroupsRowCount > 0 ? `, the largest ${grouped.groups.length} listed` : ''}.`,
          ]
        : []),
    ];

    return {
      success: true,
      message: messageParts.join(' '),
      result: {
        total: allRows.length,
        ...(isQuery ? { matchCount: matchedRows.length } : {}),
        aiColumns: this.outreachTabService.collectAiColumns(allRows),
        ...(includeRows
          ? {
              rows: isDefined(fields)
                ? pickOutreachTabFields(pageRows, fields)
                : pageRows,
              nextCursor: truncated ? String(next) : null,
              truncated,
            }
          : {}),
        ...(isDefined(grouped) ? grouped : {}),
        ...(isDefined(summaries)
          ? { summarizedRows: matchedRows.length, summaries }
          : {}),
        ...(unknownKeys.length > 0
          ? {
              warnings: [
                `No row has ${unknownKeys.map((key) => `"${key}"`).join(', ')}; check the key against aiColumns.`,
              ],
            }
          : {}),
      },
    };
  }
}

// The two names the agent sees. Each is the same read with the tab fixed, so
// "who is on this project" has one obvious tool per tab and no tab argument to
// get wrong.
@Injectable()
export class ReadProjectPeopleTool extends GetOutreachTabTool {
  description = buildReadProjectTabDescription('people');

  inputSchema = ReadProjectPeopleInputZodSchema;

  async execute(
    parameters: ToolInput,
    context: ToolExecutionContext,
  ): Promise<ToolOutput> {
    return this.run(parameters, context, 'people');
  }
}

@Injectable()
export class ReadProjectCompaniesTool extends GetOutreachTabTool {
  description = buildReadProjectTabDescription('companies');

  inputSchema = ReadProjectCompaniesInputZodSchema;

  async execute(
    parameters: ToolInput,
    context: ToolExecutionContext,
  ): Promise<ToolOutput> {
    return this.run(parameters, context, 'companies');
  }
}

@Injectable()
export class PreviewOutreachAiColumnTool implements Tool {
  description = `Preview an AI column (filter or enrichment) on up to 10 rows of the project tab. Pass the user's request as description: the server designs the typed columns (boolean, integer, number, enum, text) with the AI filtering design call, picks the model (jev for decisions from row fields, web search for outside facts) and returns the design so you can show the types. Nothing is saved. Returns the rows with their values, a previewId, token usage and an estimated cost for the full run. Then call run_ai_column without asking when needsApproval is false (the estimated full-run cost is at or under autoRunLimitUsd, or the engine reports no cost). When needsApproval is true, ask the user once and pass approvedCostUsd to run_ai_column. Load the ai-filter-enrich skill first.

For sourcing a list pass fitment instead of description: { stage, criteria: [{ key, description, mustHave, weight }] }. The model answers pass, fail or unknown per criterion; the columns fitmentOutcome, fitmentScore and fitmentReason follow from those answers: a failed must-have fails the row, and the score only ranks. stage "snapshot" for rows a search just returned (unknown means profile fetch, not fail); stage "profile" once the full profile is on the row. To rescore at the profile stage run again with rerunAll true.`;

  inputSchema = PreviewOutreachAiColumnInputZodSchema;

  constructor(
    private readonly outreachAiColumnService: OutreachAiColumnService,
    // Optional so the tool still runs where no ledger is wired (tests)
    @Optional()
    private readonly sourcingLedgerService?: SourcingLedgerService,
  ) {}

  async execute(
    parameters: ToolInput,
    context: ToolExecutionContext,
  ): Promise<ToolOutput> {
    const parsed = PreviewOutreachAiColumnInputZodSchema.safeParse(parameters);

    if (!parsed.success) {
      return {
        success: false,
        message: 'Invalid preview_ai_column input',
        error: parsed.error.message,
      };
    }

    // A second scoring with hand-written criteria would overwrite the verdicts
    // judged against the brief
    if (
      parsed.data.tab === 'people' &&
      parsed.data.fitment?.stage === 'snapshot' &&
      isDefined(this.sourcingLedgerService) &&
      isDefined(
        latestBriefForThread(
          await this.sourcingLedgerService.read(
            context.workspaceId,
            parsed.data.projectId,
          ),
          context.threadId,
        ),
      )
    ) {
      return {
        success: false,
        message:
          'People on this project are judged against its sourcing brief. Call rejudge_project_people: "check" shows whose verdict is out of date, "run" judges them again. Do not score them with a column.',
        error: 'use_rejudge_project_people',
      };
    }

    try {
      const preview = await this.outreachAiColumnService.preview({
        workspaceId: context.workspaceId,
        projectId: parsed.data.projectId,
        tab: parsed.data.tab,
        filter: parsed.data.filter,
        description: parsed.data.description,
        fitment: parsed.data.fitment,
        rowLimit: parsed.data.rowLimit,
        rowIds: parsed.data.rowIds,
        rowScope: parsed.data.rowScope,
        threadId: context.threadId,
      });
      const { scopedCount, tabTotal, unfilledForColumns } = preview.selection;
      const selectionNote =
        scopedCount < tabTotal
          ? ` This covers ${scopedCount} of the ${tabTotal} rows on the tab; ${unfilledForColumns} of them are still empty.`
          : parsed.data.tab === 'people'
            ? ' This covers the whole tab, rejected people included. If the task is about the people who passed, preview again with rowScope passed instead of running this.'
            : '';

      return {
        success: true,
        message: `Previewed ${preview.rows.length} of ${preview.total} row(s). Ask the user before running for all.${selectionNote}${
          preview.keyRenames.length > 0
            ? ` Existing columns reused: ${preview.keyRenames.join('; ')}.`
            : ''
        }`,
        result: preview,
      };
    } catch (error) {
      return {
        success: false,
        message: 'preview_ai_column failed',
        error: errorMessage(error),
      };
    }
  }
}

@Injectable()
export class RunOutreachAiColumnTool implements Tool {
  description = `Run a previewed AI column as a background job on the AI filtering queue; writes each answer into the row's otherFields (ephemeral + CRM) in chunks with a progress bar. Call after the preview. No confirmation is needed while the estimate is within the auto-run limit; above it the call is refused (cost_approval_required) until approvedCostUsd carries what the user approved. Pass rowLimit to touch only the first N unfilled rows (table order; filled rows are skipped before the cap) — required for tests / "first N" / regenerate-N. Omit rowLimit ONLY when the user explicitly asked to run for all rows. Without rowLimit, every unfilled row in scope is processed (rerunAll false still skips already-filled); a preview made on rowIds, passed or chat_upserts keeps the run to those rows. rowScope passed is the people who passed. rowScope unfilled is the whole tab, rejected people included; chat_upserts is this chat's upserts; all + rerunAll re-scores. Waits for the run (waitSeconds, default 150, max 240) and returns as soon as it is done; if it is still running, call get_ai_column_run_status ONCE with waitSeconds 120 and never check more often than once a minute: every check is a full model step. Same previewId again retries only missing/failed rows unless rerunAll is true.`;

  inputSchema = RunOutreachAiColumnInputZodSchema;

  constructor(
    private readonly outreachAiColumnRunService: OutreachAiColumnRunService,
    private readonly outreachAiColumnService: OutreachAiColumnService,
    // Optional so the tool still runs where no budget store is wired (tests)
    @Optional()
    private readonly sourcingBudgetService?: SourcingBudgetService,
  ) {}

  async execute(
    parameters: ToolInput,
    context: ToolExecutionContext,
  ): Promise<ToolOutput> {
    const parsed = RunOutreachAiColumnInputZodSchema.safeParse(parameters);

    if (!parsed.success) {
      return {
        success: false,
        message: 'Invalid run_ai_column input',
        error: parsed.error.message,
      };
    }

    const approval = await this.checkCostApproval(parsed.data, context);

    if (approval.blocked !== null) {
      return approval.blocked;
    }

    try {
      const started = await this.outreachAiColumnRunService.startRun({
        workspaceId: context.workspaceId,
        ...parsed.data,
        threadId: context.threadId,
      });
      const run = await this.outreachAiColumnRunService.waitForRun(
        started.runId,
        parsed.data.waitSeconds * 1000,
      );
      const summary = this.outreachAiColumnRunService.summarize(run);
      const usage = (
        run as {
          usage?: { estimatedCostUsd?: number | null } | null;
        }
      )?.usage;
      const spentUsd =
        usage?.estimatedCostUsd ?? approval.estimatedCostUsd ?? undefined;
      const runBudget =
        isDefined(spentUsd) && spentUsd > 0
          ? await this.sourcingBudgetService?.recordSpend({
              workspaceId: context.workspaceId,
              projectId: parsed.data.projectId,
              usd: spentUsd,
            })
          : undefined;

      return {
        success: run.status !== 'failed',
        message: describeRun(summary),
        result: {
          ...summary,
          ...(runBudget?.runCapUsd !== undefined && { runBudget }),
        },
      };
    } catch (error) {
      return {
        success: false,
        message: 'run_ai_column failed',
        error: errorMessage(error),
      };
    }
  }

  // Money is the one thing a run needs approval for: under the limit the agent
  // runs at once, over it the user is asked once and the amount is passed back.
  private async checkCostApproval(
    input: z.infer<typeof RunOutreachAiColumnInputZodSchema>,
    context: ToolExecutionContext,
  ): Promise<{
    blocked: ToolOutput | null;
    estimatedCostUsd?: number;
  }> {
    const preview = await this.outreachAiColumnService.getPreviewState(
      input.previewId,
    );

    if (!preview) {
      return { blocked: null };
    }

    const estimatedCostUsd =
      estimateRunCostUsd({
        estimatedRunCostUsd: preview.estimatedRunCostUsd,
        estimatedPerRowUsd: preview.estimatedPerRowUsd,
        rowLimit: input.rowLimit,
        rowIdCount: input.rowIds?.length,
      }) ?? undefined;
    // A column whose engine reports no cost never blocks, even when the run
    // cap is spent
    const budget =
      isDefined(estimatedCostUsd) && estimatedCostUsd > 0
        ? await this.sourcingBudgetService?.check({
            workspaceId: context.workspaceId,
            projectId: input.projectId,
            estimatedUsd: estimatedCostUsd,
            tool: 'run_ai_column',
          })
        : undefined;

    if (isDefined(budget) && !budget.allowed) {
      return {
        blocked: {
          success: false,
          message:
            budget.message ?? 'The run budget does not cover this column',
          error: 'run_budget_exhausted',
          result: { estimatedCostUsd },
        },
        estimatedCostUsd,
      };
    }

    if (
      !needsCostApproval({
        estimatedCostUsd: estimatedCostUsd ?? null,
        approvedCostUsd: input.approvedCostUsd,
      })
    ) {
      return { blocked: null, estimatedCostUsd };
    }

    const limit = getAiColumnAutoRunMaxUsd();

    return {
      blocked: {
        success: false,
        message: `This run is estimated at about $${(estimatedCostUsd ?? 0).toFixed(2)}, over the $${limit.toFixed(2)} that runs without asking. Ask the user once to approve it (up to that amount, or the enrichment cap they approved for the whole list build), then call run_ai_column again with approvedCostUsd set to the amount they approved.`,
        error: 'cost_approval_required',
        result: { estimatedCostUsd, autoRunLimitUsd: limit },
      },
      estimatedCostUsd,
    };
  }
}

const describeRun = (summary: {
  status: string;
  answered: number;
  failed: number;
  done: number;
  total: number;
  error?: string;
  note?: string;
}): string => {
  if (summary.status === 'completed') {
    return `Column filled for ${summary.answered} of ${summary.total} row(s); ${summary.failed} failed${summary.failed > 0 ? ' (not "no")' : ''}. ${summary.note ?? (summary.failed > 0 ? 'Call run_ai_column again with the same previewId to retry only those.' : '')}`.trim();
  }

  if (summary.status === 'failed') {
    return `Run stopped: ${summary.error ?? 'unknown error'} (${summary.answered} of ${summary.total} filled so far).`;
  }

  if (summary.status === 'cancelled') {
    return `Run cancelled at ${summary.done} of ${summary.total} row(s). Filled rows are kept.`;
  }

  return `Still running in the background: ${summary.done} of ${summary.total} row(s) done. It continues and shows progress above the table. Check once more with get_ai_column_run_status (waitSeconds 120); do not check more often than once a minute.`;
};

@Injectable()
export class GetOutreachAiColumnRunStatusTool implements Tool {
  description = `Check an AI column run started by run_ai_column: status, rows done / total, failed rows, tokens and cost so far. Waits for the run to finish (waitSeconds, default 120, max 240) and returns as soon as it is done, so one call replaces many polls. Never call it more than once a minute.`;

  inputSchema = GetAiColumnRunStatusInputZodSchema;

  constructor(
    private readonly outreachAiColumnRunService: OutreachAiColumnRunService,
  ) {}

  async execute(parameters: ToolInput): Promise<ToolOutput> {
    const parsed = GetAiColumnRunStatusInputZodSchema.safeParse(parameters);

    if (!parsed.success) {
      return {
        success: false,
        message: 'Invalid get_ai_column_run_status input',
        error: parsed.error.message,
      };
    }

    const run = await this.outreachAiColumnRunService.getRun(parsed.data.runId);

    if (!run) {
      return {
        success: false,
        message: 'Run not found or expired.',
        error: 'run_not_found',
      };
    }

    const waited =
      parsed.data.waitSeconds > 0
        ? await this.outreachAiColumnRunService
            .waitForRun(run.runId, parsed.data.waitSeconds * 1000)
            .catch(() => run)
        : run;
    const summary = this.outreachAiColumnRunService.summarize(waited);

    return { success: true, message: describeRun(summary), result: summary };
  }
}

@Injectable()
export class CancelOutreachAiColumnRunTool implements Tool {
  description = `Cancel a running AI column immediately. Rows already filled are kept; the project is unblocked for a new run.`;

  inputSchema = AiColumnRunIdInputZodSchema;

  constructor(
    private readonly outreachAiColumnRunService: OutreachAiColumnRunService,
  ) {}

  async execute(parameters: ToolInput): Promise<ToolOutput> {
    const parsed = AiColumnRunIdInputZodSchema.safeParse(parameters);

    if (!parsed.success) {
      return {
        success: false,
        message: 'Invalid cancel_ai_column_run input',
        error: parsed.error.message,
      };
    }

    const run = await this.outreachAiColumnRunService.cancelRun(
      parsed.data.runId,
    );

    if (!run) {
      return {
        success: false,
        message: 'Run not found or expired.',
        error: 'run_not_found',
      };
    }

    return {
      success: true,
      message: `Cancel requested (${run.status}). Filled rows are kept.`,
      result: this.outreachAiColumnRunService.summarize(run),
    };
  }
}

@Injectable()
export class RemoveOutreachAiColumnTool implements Tool {
  description = `Remove AI column(s) from every row in the project tab (ephemeral Find list + CRM). Deletes the value keys and otherFields.aiColumns meta. Use when the user asks to delete / undo / drop a column by name or key. Does not restore previous cell values if the column was reused and overwritten.`;

  inputSchema = RemoveOutreachAiColumnInputZodSchema;

  constructor(private readonly outreachTabService: OutreachTabService) {}

  async execute(
    parameters: ToolInput,
    context: ToolExecutionContext,
  ): Promise<ToolOutput> {
    const parsed = RemoveOutreachAiColumnInputZodSchema.safeParse(parameters);

    if (!parsed.success) {
      return {
        success: false,
        message: 'Invalid remove_ai_column input',
        error: parsed.error.message,
      };
    }

    try {
      const removed = await this.outreachTabService.removeAiColumns({
        workspaceId: context.workspaceId,
        ...parsed.data,
      });

      return {
        success: true,
        message:
          removed.rowsTouched === 0
            ? `No rows held column(s) ${removed.columnKeys.join(', ')}.`
            : `Removed ${removed.columnKeys.join(', ')} from ${removed.rowsTouched} row(s) (${removed.ephemeralUpdated} ephemeral, ${removed.crmUpdated} CRM).`,
        result: removed,
      };
    } catch (error) {
      return {
        success: false,
        message: 'remove_ai_column failed',
        error: errorMessage(error),
      };
    }
  }
}

@Injectable()
export class GenerateOutreachTableViewTool implements Tool {
  description = `Propose table filters and a sort from the user's words, using the columns the table really has (including AI columns). It decides whether a filter and/or a sort is needed at all: a request to add a column or answer a question ("revenue of each", "how many employees") needs neither and returns needsFilter=false, needsSort=false. Nothing is applied. Returns the filters, the sort, a one-line summary and how many rows would match. Show it to the user, then call apply_table_view with it unchanged if it is wanted.`;

  inputSchema = GenerateOutreachTableViewInputZodSchema;

  constructor(
    private readonly outreachTableViewService: OutreachTableViewService,
  ) {}

  async execute(
    parameters: ToolInput,
    context: ToolExecutionContext,
  ): Promise<ToolOutput> {
    const parsed =
      GenerateOutreachTableViewInputZodSchema.safeParse(parameters);

    if (!parsed.success) {
      return {
        success: false,
        message: 'Invalid generate_table_view input',
        error: parsed.error.message,
      };
    }

    try {
      const view = await this.outreachTableViewService.generate({
        workspaceId: context.workspaceId,
        ...parsed.data,
      });

      return {
        success: true,
        message:
          view.needsFilter || view.needsSort
            ? `${view.summary} (${view.matchCount} of ${view.total} rows). Not applied yet.`
            : 'No filter or sort is needed for this request.',
        result: view,
      };
    } catch (error) {
      return {
        success: false,
        message: 'generate_table_view failed',
        error: errorMessage(error),
      };
    }
  }
}

@Injectable()
export class ApplyOutreachTableViewTool implements Tool {
  description = `Apply filters and a sort to the project's People or Companies table, as proposed by generate_table_view (pass them unchanged). Everyone viewing the project sees it immediately and it is kept for the project; a bar above the table lists the filters and sort with a Clear button. Pass clear=true to remove them.`;

  inputSchema = ApplyOutreachTableViewInputZodSchema;

  constructor(
    private readonly outreachTableViewService: OutreachTableViewService,
  ) {}

  async execute(
    parameters: ToolInput,
    context: ToolExecutionContext,
  ): Promise<ToolOutput> {
    const parsed = ApplyOutreachTableViewInputZodSchema.safeParse(parameters);

    if (!parsed.success) {
      return {
        success: false,
        message: 'Invalid apply_table_view input',
        error: parsed.error.message,
      };
    }

    try {
      const applied = await this.outreachTableViewService.apply({
        workspaceId: context.workspaceId,
        projectId: parsed.data.projectId,
        tab: parsed.data.tab,
        filters: parsed.data.clear === true ? [] : parsed.data.filters,
        sort: parsed.data.clear === true ? null : (parsed.data.sort ?? null),
        summary: parsed.data.summary,
      });

      return {
        success: true,
        message:
          applied.view.filters.length === 0 && applied.view.sort === null
            ? 'Filters and sort cleared.'
            : `Applied: ${applied.view.summary} (${applied.matchCount} of ${applied.total} rows).${applied.warnings.length > 0 ? ` Only in part: ${applied.warnings.join(' ')}` : ''}`,
        result: applied,
      };
    } catch (error) {
      return {
        success: false,
        message: 'apply_table_view failed',
        error: errorMessage(error),
      };
    }
  }
}
