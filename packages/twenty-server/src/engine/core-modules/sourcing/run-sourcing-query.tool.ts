import { Injectable } from '@nestjs/common';

import { isNonEmptyString } from '@sniptt/guards';
import { z } from 'zod';

import { SourcingService } from 'src/engine/core-modules/sourcing/sourcing.service';
import { type ToolExecutionContext } from 'src/engine/core-modules/tool/types/tool-execution-context.type';
import { type ToolInput } from 'src/engine/core-modules/tool/types/tool-input.type';
import { type ToolOutput } from 'src/engine/core-modules/tool/types/tool-output.type';
import { type Tool } from 'src/engine/core-modules/tool/types/tool.type';

const RunSourcingQueryInputZodSchema = z.object({
  projectId: z
    .string()
    .optional()
    .describe(
      'The project whose tab receives the rows; defaults to the project open',
    ),
  source: z
    .enum(['linkedin', 'harvest', 'bright-data', 'serp', 'web-llm'])
    .optional()
    .describe('The database to query. Required unless cursor is given.'),
  entity: z
    .enum(['people', 'company'])
    .optional()
    .describe('People or companies. Required unless cursor is given.'),
  variant: z
    .string()
    .optional()
    .describe(
      'linkedin: classic | sales_navigator | recruiter (omit to use the seat). bright-data: instant for a literal lookup.',
    ),
  query: z
    .object({
      keywords: z
        .string()
        .optional()
        .describe(
          'linkedin: keyword boolean (UPPERCASE AND/OR/NOT, "phrases"). serp: the Google query, site: and quotes included.',
        ),
      filters: z
        .record(z.string(), z.unknown())
        .optional()
        .describe(
          'linkedin: Unipile searchParameters for the variant. harvest: Sales Navigator searchParameters. bright-data: titles, excludeTitleWords, companyNames, skills, countryCodes, cities, industries, organizationTypes, fundingStages, sizeBuckets, foundedFrom, foundedTo, specialtiesAny.',
        ),
      url: z
        .string()
        .optional()
        .describe(
          'linkedin: a pasted search URL. bright-data instant: a website or LinkedIn URL.',
        ),
      text: z
        .string()
        .optional()
        .describe(
          'web-llm: the request in plain words. bright-data instant: a short literal.',
        ),
    })
    .optional(),
  cursor: z
    .string()
    .optional()
    .describe(
      "The previous result's cursor: fetches the same query's next page. Replaces source, entity, variant and query.",
    ),
  want: z
    .number()
    .int()
    .min(1)
    .max(200)
    .optional()
    .describe(
      'Rows to fetch in this call (default 25). Probe small first, then page on with the cursor.',
    ),
  maxUsd: z
    .number()
    .positive()
    .optional()
    .describe('The most this call may spend; lowers want to fit'),
  rationale: z
    .string()
    .describe('One sentence: why this query, and what you expect it to add'),
});

const DESCRIPTION = `Run one query against one database and add its rows to the project tab. The rows never come back: you get counts and a summary.
Every call removes duplicates (within the page, against the tab, against the CRM), judges new rows against the brief's requirement, records the query on the ledger, and returns: fetched, duplicates, newRows, alreadyOnTab, alreadyInCrm, judged, qualifiedNew, precision, topFailReasons, a sample with verdicts, providerTotal, fetchableRemaining, capped, cursor, progress against the target, spend, and advice (continue | refine | broaden | switch_source | stop).
Write the query in the database's own terms. Sources:
- linkedin: the member's own seat (classic, Sales Navigator, Recruiter; Recruiter has no company search). Free, 1,000 results per search.
- harvest: Sales Navigator filters without a seat. $0.004 per record, 2,500 per search.
- bright-data: structured filters over LinkedIn-derived data ($0.002 per record, 1,100 per query), or instant for one website, URL or short literal.
- serp: Google. Write the Google query (site:linkedin.com/in, quotes, OR). Per request, 10 results a page, about 100 per query.
- web-llm: an LLM searching the web, for lists no database covers (speakers, award winners, people in the news). Up to 20 rows, each with the page that named it.
A query refused as written comes back with refused: true and how to fix it; nothing is spent. A repeat of the same query and page comes back with repeatOf and spends nothing.`;

// The one search tool the agent uses: every database goes through the same
// dedupe, judge, tab and ledger path in SourcingService
@Injectable()
export class RunSourcingQueryTool implements Tool {
  description = DESCRIPTION;
  inputSchema = RunSourcingQueryInputZodSchema;

  constructor(private readonly sourcingService: SourcingService) {}

  async execute(
    parameters: ToolInput,
    context: ToolExecutionContext,
  ): Promise<ToolOutput> {
    const parsed = RunSourcingQueryInputZodSchema.safeParse(parameters);

    if (!parsed.success) {
      return {
        success: false,
        message: 'Invalid run_sourcing_query input',
        error: parsed.error.issues
          .map((issue) => `${issue.path.join('.')}: ${issue.message}`)
          .join('; '),
      };
    }

    const input = parsed.data;
    const projectId = isNonEmptyString(input.projectId)
      ? input.projectId.trim()
      : context.projectId;

    const result = await this.sourcingService.runQuery({
      ...(input.source !== undefined && { source: input.source }),
      ...(input.entity !== undefined && { entity: input.entity }),
      ...(input.variant !== undefined && { variant: input.variant }),
      ...(input.query !== undefined && { query: input.query }),
      ...(input.cursor !== undefined && { cursor: input.cursor }),
      ...(input.want !== undefined && { want: input.want }),
      ...(input.maxUsd !== undefined && { maxUsd: input.maxUsd }),
      rationale: input.rationale,
      context: {
        workspaceId: context.workspaceId,
        projectId,
        threadId: context.threadId,
        userId: context.userId,
      },
    });
    const error = typeof result.error === 'string' ? result.error : undefined;

    return {
      success: error === undefined,
      message:
        error === undefined
          ? `Queried ${String(result.source ?? input.source)}: ${String(result.newRows ?? 0)} new rows`
          : 'run_sourcing_query did not run',
      result,
      ...(error !== undefined && { error }),
    };
  }
}
