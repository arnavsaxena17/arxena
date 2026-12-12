import { Injectable, Logger } from '@nestjs/common';

import { isNonEmptyString } from '@sniptt/guards';

import { BRIGHT_DATA_COST_PER_RECORD_USD } from 'src/engine/core-modules/bright-data/ludicrous/constants/bright-data-ludicrous-pricing.const';
import { BrightDataLudicrousPlannerService } from 'src/engine/core-modules/bright-data/services/ludicrous/bright-data-ludicrous-planner.service';
import { SourcingService } from 'src/engine/core-modules/sourcing/sourcing.service';
import {
  SearchBrightDataBusinessToolInputZodSchema,
  type SearchBrightDataBusinessToolInput,
} from 'src/engine/core-modules/tool/tools/bright-data-business-search-tool/search-bright-data-business-tool-input.type';
import { type ToolExecutionContext } from 'src/engine/core-modules/tool/types/tool-execution-context.type';
import { type ToolInput } from 'src/engine/core-modules/tool/types/tool-input.type';
import { type ToolOutput } from 'src/engine/core-modules/tool/types/tool-output.type';
import { type Tool } from 'src/engine/core-modules/tool/types/tool.type';

// A look without a confirmed budget: about $0.05
const PROBE_ROWS = 25;
const INSTANT_DEFAULT_ROWS = 10;
// Spend cap for a fetch whose caller named none
const DEFAULT_FETCH_BUDGET_USD = 1;
// run_sourcing_query fetches at most this many rows a call
const MAX_ROWS_PER_CALL = 200;

type QueryResult = Record<string, unknown>;

const numberOf = (result: QueryResult, key: string): number =>
  typeof result[key] === 'number' ? (result[key] as number) : 0;

// Bright Data Business Search for workflows and REST callers. It runs on the
// same pipeline as run_sourcing_query (dedupe against the tab and the CRM,
// the snapshot judge, the tab, the ledger, the budget): this tool only turns
// its older inputs into run_sourcing_query calls. A natural-language request
// goes through the planner's filter step, one call per planned slice.
@Injectable()
export class SearchBrightDataBusinessTool implements Tool {
  private readonly logger = new Logger(SearchBrightDataBusinessTool.name);

  description = `Search Bright Data Business Search for companies or people and write every result to the project tab (a project is required). Billed $0.002 per returned record.
- filters: structured Bright Data filters (titles, companyNames, countryCodes, cities, industries, sizeBuckets, fundingStages, ...). Runs as given.
- query with mode ludicrous (default): a natural-language set ("CFOs of fintechs in Bengaluru"). It is turned into filter slices and each slice is fetched in order.
- mode instant: one website, LinkedIn URL or short literal; a website or URL is cut to the exact match.
Without execute or autoExecute a ludicrous call is a probe of about ${PROBE_ROWS} rows. With either, it fetches up to targetCount inside maxBudgetUsd (default $${DEFAULT_FETCH_BUDGET_USD}).
Results carry counts, the judge's precision and fail reasons, never the records. Agents use run_sourcing_query with source "bright-data" instead.`;

  inputSchema = SearchBrightDataBusinessToolInputZodSchema;

  constructor(
    private readonly sourcingService: SourcingService,
    private readonly plannerService: BrightDataLudicrousPlannerService,
  ) {}

  async execute(
    parameters: ToolInput,
    context: ToolExecutionContext,
  ): Promise<ToolOutput> {
    const parsed =
      SearchBrightDataBusinessToolInputZodSchema.safeParse(parameters);

    if (!parsed.success) {
      return {
        success: false,
        message: 'Failed to search Bright Data',
        error: parsed.error.message,
      };
    }

    const input = parsed.data;
    const projectId = isNonEmptyString(input.projectId)
      ? input.projectId
      : context.projectId;

    if (!isNonEmptyString(projectId)) {
      return {
        success: false,
        message: 'Bright Data writes to the project tab',
        error:
          'projectId is required. Pass the project id whose tab should receive the rows (create_one_project or find_many_projects returns it), then retry.',
      };
    }

    if (input.filters === undefined && !isNonEmptyString(input.query)) {
      return {
        success: false,
        message: 'Failed to search Bright Data',
        error: 'query or filters is required',
      };
    }

    try {
      const result =
        input.mode === 'instant'
          ? await this.runInstant(input, projectId, context)
          : await this.runFiltered(input, projectId, context);
      const error = typeof result.error === 'string' ? result.error : undefined;

      return {
        success: error === undefined,
        message:
          error === undefined
            ? `Bright Data: ${numberOf(result, 'count')} new rows on the ${input.entity === 'company' ? 'companies' : 'people'} tab, $${numberOf(result, 'spentUsd').toFixed(3)} spent`
            : 'Bright Data search did not run',
        result,
        ...(error !== undefined && { error }),
      };
    } catch (error) {
      this.logger.error('Bright Data business search failed', error);

      return {
        success: false,
        message: 'Failed to search Bright Data',
        error: error instanceof Error ? error.message : String(error),
      };
    }
  }

  private async runInstant(
    input: SearchBrightDataBusinessToolInput,
    projectId: string,
    context: ToolExecutionContext,
  ): Promise<QueryResult> {
    const result = await this.query(input, projectId, context, {
      variant: 'instant',
      query: { text: input.query },
      want: input.limit ?? INSTANT_DEFAULT_ROWS,
    });

    return this.withLegacyFields(result, [result]);
  }

  // Structured filters run as one query; a sentence is planned into slices
  // first, and the slices are fetched in priority order until the target or
  // the budget is reached
  private async runFiltered(
    input: SearchBrightDataBusinessToolInput,
    projectId: string,
    context: ToolExecutionContext,
  ): Promise<QueryResult> {
    const fetchAll = input.execute === true || input.autoExecute === true;
    const budgetUsd = fetchAll
      ? (input.maxBudgetUsd ?? DEFAULT_FETCH_BUDGET_USD)
      : PROBE_ROWS * BRIGHT_DATA_COST_PER_RECORD_USD;
    const target = fetchAll
      ? (input.targetCount ??
        Math.floor(budgetUsd / BRIGHT_DATA_COST_PER_RECORD_USD))
      : PROBE_ROWS;
    const filterSets =
      input.filters !== undefined
        ? [input.filters]
        : await this.planFilters(input, projectId, context);

    const results: QueryResult[] = [];
    let spentUsd = 0;
    let newRows = 0;

    for (const filters of filterSets) {
      const remainingUsd = budgetUsd - spentUsd;
      const want = Math.min(target - newRows, MAX_ROWS_PER_CALL);

      if (want < 1 || remainingUsd < BRIGHT_DATA_COST_PER_RECORD_USD) {
        break;
      }

      let result = await this.query(input, projectId, context, {
        query: { filters },
        want,
        maxUsd: remainingUsd,
      });

      results.push(result);
      spentUsd += numberOf(result, 'costUsd');
      newRows += numberOf(result, 'newRows');

      // Page the slice while it keeps paying off and the budget lasts
      while (
        fetchAll &&
        typeof result.cursor === 'string' &&
        newRows < target &&
        budgetUsd - spentUsd >= BRIGHT_DATA_COST_PER_RECORD_USD &&
        (result.advice as { next?: string } | undefined)?.next === 'continue'
      ) {
        result = await this.query(input, projectId, context, {
          cursor: result.cursor,
          want: Math.min(target - newRows, MAX_ROWS_PER_CALL),
          maxUsd: budgetUsd - spentUsd,
        });
        results.push(result);
        spentUsd += numberOf(result, 'costUsd');
        newRows += numberOf(result, 'newRows');
      }
    }

    return this.withLegacyFields(results.at(-1) ?? {}, results);
  }

  private async planFilters(
    input: SearchBrightDataBusinessToolInput,
    projectId: string,
    context: ToolExecutionContext,
  ): Promise<Record<string, unknown>[]> {
    const plan = await this.plannerService.planShardFilters({
      workspaceId: context.workspaceId,
      projectId,
      entity: input.entity,
      rawQuery: input.query ?? '',
      ...(input.targetCount !== undefined && {
        targetCount: input.targetCount,
      }),
      ...(input.industries !== undefined && {
        industryLabels: input.industries,
      }),
      userWorkspaceId: context.userWorkspaceId ?? null,
    });

    return [...plan.shards]
      .sort((left, right) => left.priority - right.priority)
      .map((shard) => shard.filter as Record<string, unknown>);
  }

  private query(
    input: SearchBrightDataBusinessToolInput,
    projectId: string,
    context: ToolExecutionContext,
    request: {
      variant?: string;
      query?: { text?: string; filters?: Record<string, unknown> };
      cursor?: string;
      want: number;
      maxUsd?: number;
    },
  ): Promise<QueryResult> {
    return this.sourcingService.runQuery({
      source: 'bright-data',
      entity: input.entity,
      ...request,
      rationale: isNonEmptyString(input.query)
        ? input.query
        : 'Bright Data filter search',
      context: {
        workspaceId: context.workspaceId,
        projectId,
        threadId: context.threadId,
        userId: context.userId,
      },
    });
  }

  // Workflow steps read count, spentUsd and summary from earlier versions of
  // this tool; the run_sourcing_query fields come alongside
  private withLegacyFields(
    last: QueryResult,
    results: QueryResult[],
  ): QueryResult {
    const count = results.reduce(
      (sum, result) => sum + numberOf(result, 'newRows'),
      0,
    );
    const spentUsd =
      Math.round(
        results.reduce((sum, result) => sum + numberOf(result, 'costUsd'), 0) *
          1000,
      ) / 1000;
    const qualifiedNew = results.reduce(
      (sum, result) => sum + numberOf(result, 'qualifiedNew'),
      0,
    );
    const failed = results.find((result) => typeof result.error === 'string');

    return {
      ...last,
      ...(failed !== undefined &&
        results.length === 1 && { error: failed.error }),
      queries: results.length,
      count,
      qualifiedNew,
      spentUsd,
      summary: `${results.length} ${results.length === 1 ? 'query' : 'queries'}: ${count} new rows, ${qualifiedNew} qualified, $${spentUsd.toFixed(3)} spent.`,
    };
  }
}
