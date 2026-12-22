import { Injectable } from '@nestjs/common';

import { isNonEmptyString } from '@sniptt/guards';
import { z } from 'zod';

import { SourcingService } from 'src/engine/core-modules/sourcing/sourcing.service';
import { ResdexSearchZodSchema } from 'src/engine/core-modules/sourcing/sources/utils/resdex-search.util';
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
    .enum(['linkedin', 'harvest', 'bright-data', 'serp', 'web-llm', 'naukri'])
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
      'linkedin: classic | sales_navigator | recruiter (omit to use the seat). bright-data: instant for a literal lookup. naukri: resdex (the Resdex search open in the computer browser) | hiring (the job applies list open in the computer browser).',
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
          'linkedin: a pasted search URL. bright-data instant: a website or LinkedIn URL. naukri: part of the open tab URL (for example its sid) when several Naukri tabs are open.',
        ),
      text: z
        .string()
        .optional()
        .describe(
          'web-llm: the request in plain words. bright-data instant: a short literal.',
        ),
      folder: z
        .enum(['apply_inbox', 'others'])
        .optional()
        .describe(
          'naukri hiring: the applies folder. apply_inbox (default) is the applicants, read from the Excel with phone and email. others is the applies Naukri kept out of the inbox (outside the job filters): no Excel, read from the list, no phone or email until unlocked on Naukri.',
        ),
      resdex: ResdexSearchZodSchema.optional().describe(
        'naukri resdex: the search to run. The server fills the Resdex form with it, presses Search and reads the result. Omit it to read the search already open in the computer browser (set by hand for filters not here: department, industry, education, diversity).',
      ),
    })
    .optional(),
  cursor: z
    .string()
    .optional()
    .describe(
      "The previous result's cursor: fetches the same query's next page. Replaces source, entity, variant and query.",
    ),
  resumeQueryId: z
    .string()
    .optional()
    .describe(
      'A queryId from an earlier result or get_sourcing_ledger: resumes that query from its saved cursor, even in a later chat. Replaces cursor, source, entity, variant and query.',
    ),
  want: z
    .number()
    .int()
    .min(1)
    .max(200)
    .optional()
    .describe(
      'Rows per page (default 25, max 200; naukri always reads 160). How many pages run is decided by the judge, not by this.',
    ),
  maxUsd: z
    .number()
    .positive()
    .optional()
    .describe('The most this call may spend over all its pages'),
  tier: z
    .string()
    .max(60)
    .optional()
    .describe(
      'Short name of the tier this search belongs to ("Insulators", "Tiles and ceramics"). Every row it finds carries it in the tab\'s Search tier column. Pass it on every call of that tier, resumed ones too.',
    ),
  rationale: z
    .string()
    .describe('One sentence: why this query, and what you expect it to add'),
});

const DESCRIPTION = `Run one query against one database and add its rows to the project tab. The rows never come back: you get counts and a summary.
Paging follows the judge: the call fetches page after page while the last page held a row that passed or might pass (unknown), and stops when a page with new rows has none, the brief's target is met, the query reaches the source's row cap, or the source runs out. Naukri reads on past a page without a pass, up to 2,000 people per search. There is no time limit: a long search returns when it is done. stopReason says which: no_pass_on_page | target_met | row_cap | exhausted | repeat (this search was already read: resume or change it, stopDetail says which) | interrupted (a restart: resume it) | budget | unjudged (no judge verdicts, one page per call) | source_error. Record the brief with get_sourcing_ledger before the first search: without one the call is refused and nothing is fetched.
Every page removes duplicates (within the page, against the tab, against the CRM), judges new rows against the brief's requirement and records the page on the ledger with its cursor. The result returns: pagesFetched, fetched, duplicates, newRows, alreadyOnTab, alreadyInCrm, judged, qualifiedNew, newPasses (names, titles and employers of the new passes: report them from here), precision, topFailReasons, a sample with verdicts, fetchedTotal and judgedPassTotal (the whole query, over every call), providerTotal, fetchableRemaining, pagesLeft (provider pages after this one, even past the cap), capped, cursor, stopReason, progress against the target, spend, and advice (continue | refine | broaden | switch_source | stop).
Resume a query with its cursor in the same chat, or with resumeQueryId (from the result or get_sourcing_ledger) at any later time.
Write the query in the database's own terms. Sources:
- linkedin: the member's own seat (classic, Sales Navigator, Recruiter; Recruiter has no company search). Free, 1,000 results per search.
- harvest: Sales Navigator filters without a seat. $0.004 per record, 1,000 per search.
- bright-data: structured filters over LinkedIn-derived data ($0.002 per record, 1,100 per query), or instant for one website, URL or short literal.
- serp: Google. Write the Google query (site:linkedin.com/in, quotes, OR). Per request, 10 results a page, about 100 per query.
- web-llm: an LLM searching the web, for lists no database covers (speakers, award winners, people in the news). Up to 20 rows, each with the page that named it.
- naukri: the recruiter's Naukri session in the computer browser, 160 per page. Reading more than 1,000 people of one search is a waste: when the page shows more, narrow it first (experience, salary, activity, employer, a more specific keyword or designation). variant resdex runs query.resdex (keywords, designation, experience, locations, salary, active in, companies, notice period) on the Resdex form and reads it, or reads the open Resdex search when query.resdex is omitted (snapshots, no contacts); variant hiring downloads each applies page's Excel (contacts and screening answers included). Log in first. A search matching more than 1,000 is refused with its count unless acceptLargePool; countOnly returns the count and reads nobody. Without query.resdex the query is the open tab (query.url picks a tab).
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
      ...(input.resumeQueryId !== undefined && {
        resumeQueryId: input.resumeQueryId,
      }),
      ...(input.want !== undefined && { want: input.want }),
      ...(input.maxUsd !== undefined && { maxUsd: input.maxUsd }),
      rationale: input.rationale,
      // The model sometimes writes the label as HTML ("Tiles &amp; Ceramics")
      ...(input.tier !== undefined && {
        tier: input.tier.replace(/&amp;/gi, '&'),
      }),
      context: {
        workspaceId: context.workspaceId,
        projectId,
        threadId: context.threadId,
        userId: context.userId,
        ...(context.workspaceMemberId !== undefined && {
          workspaceMemberId: context.workspaceMemberId,
        }),
      },
    });
    const error = typeof result.error === 'string' ? result.error : undefined;

    return {
      success: error === undefined,
      message:
        error === undefined
          ? `Queried ${String(result.source ?? input.source)}: ${String(result.newRows ?? 0)} new rows over ${String(result.pagesFetched ?? 0)} page(s), stopped: ${String(result.stopReason ?? 'n/a')}`
          : 'run_sourcing_query did not run',
      result,
      ...(error !== undefined && { error }),
    };
  }
}
