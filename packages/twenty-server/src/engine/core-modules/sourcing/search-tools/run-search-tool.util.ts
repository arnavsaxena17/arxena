import { isNonEmptyString } from '@sniptt/guards';
import { z } from 'zod';

import { type OutreachEntity } from 'src/engine/core-modules/outreach-command/rows/outreach-rows.types';
import { type SourcingSearchToolName } from 'src/engine/core-modules/sourcing/constants/sourcing-search-tools.const';
import { type SourcingService } from 'src/engine/core-modules/sourcing/sourcing.service';
import {
  type SourcingPageReader,
  type SourcingQuery,
} from 'src/engine/core-modules/sourcing/sources/sourcing-page.type';
import { type ToolExecutionContext } from 'src/engine/core-modules/tool/types/tool-execution-context.type';
import { type ToolOutput } from 'src/engine/core-modules/tool/types/tool-output.type';

// The fields every search tool takes besides its database's own
export const SEARCH_RUN_FIELDS = {
  projectId: z
    .string()
    .optional()
    .describe(
      'The project whose tab receives the rows; defaults to the project open',
    ),
  resumeQueryId: z
    .string()
    .optional()
    .describe(
      'A queryId from an earlier result of this tool or get_sourcing_ledger: reads that query on from where it stopped, even in a later chat. Send no search fields with it.',
    ),
  want: z
    .number()
    .int()
    .min(1)
    .max(200)
    .optional()
    .describe('Rows per page (default 25). maxPages says how many pages run.'),
  maxPages: z
    .number()
    .int()
    .min(1)
    .optional()
    .describe(
      'Pages to read in this call (default 1; a Naukri applies list is read to its end). Look at a first page before you ask for many, then read on with resumeQueryId.',
    ),
  savePasses: z
    .boolean()
    .optional()
    .describe(
      'true: people who pass are saved to the CRM and their profiles opened, Resdex ones within naukriProfileCredits. Default false: they stay on the tab until you choose whom to save and open. A resumed query keeps its setting.',
    ),
  tier: z
    .string()
    .max(60)
    .optional()
    .describe(
      'Short name of the tier this search belongs to ("Hospitals"), kept on every row it finds. Pass it on every call of that tier.',
    ),
  rationale: z
    .string()
    .optional()
    .describe('One sentence: why this query, and what it should add'),
};

export const PAID_SEARCH_RUN_FIELDS = {
  ...SEARCH_RUN_FIELDS,
  maxUsd: z
    .number()
    .positive()
    .optional()
    .describe('The most this call may spend over all its pages'),
};

const RUN_FIELD_NAMES = new Set(Object.keys(PAID_SEARCH_RUN_FIELDS));

// The query to run, or why the input cannot be one
export type SearchToolQuery =
  | { entity?: OutreachEntity; query: SourcingQuery }
  | { refusal: string };

export type SearchToolDefinition = {
  name: SourcingSearchToolName;
  inputSchema: z.ZodObject;
  reader: SourcingPageReader;
  // Turns the database's own fields into the query that is saved and read
  buildQuery: (fields: Record<string, unknown>) => SearchToolQuery;
};

export type SearchToolContext = Pick<
  ToolExecutionContext,
  'workspaceId' | 'workspaceMemberId' | 'userId' | 'threadId' | 'projectId'
>;

// Models send null, "" or [] for a field they mean to leave out
const isLeftOut = (value: unknown): boolean =>
  value === null ||
  value === undefined ||
  value === '' ||
  (Array.isArray(value) && value.length === 0);

const describeIssues = (error: z.ZodError, schema: z.ZodObject): string => {
  const problems = error.issues
    .map((issue) => `${issue.path.join('.') || 'input'}: ${issue.message}`)
    .join('; ');
  const hasUnknownField = error.issues.some(
    (issue) => issue.code === 'unrecognized_keys' && issue.path.length === 0,
  );

  // A model that guessed a field name needs the real ones, not just a refusal
  return hasUnknownField
    ? `${problems}. This tool takes: ${Object.keys(schema.shape).join(', ')}.`
    : problems;
};

// Every search tool runs through here: strict input, then the shared dedupe,
// judge, tab and ledger path in SourcingService
export const runSearchTool = async ({
  definition,
  parameters,
  context,
  sourcingService,
}: {
  definition: SearchToolDefinition;
  parameters: Record<string, unknown>;
  context: SearchToolContext;
  sourcingService: Pick<SourcingService, 'runQuery'>;
}): Promise<ToolOutput> => {
  const { name, inputSchema, reader } = definition;
  const fail = (error: string): ToolOutput => ({
    success: false,
    message: `${name} did not run`,
    error,
  });
  const parsed = inputSchema.safeParse(
    Object.fromEntries(
      Object.entries(parameters).filter(([, value]) => !isLeftOut(value)),
    ),
  );

  if (!parsed.success) {
    return fail(
      `${describeIssues(parsed.error, inputSchema)} Nothing was fetched.`,
    );
  }

  const input = parsed.data as z.infer<
    z.ZodObject<typeof PAID_SEARCH_RUN_FIELDS>
  >;
  const fields = Object.fromEntries(
    Object.entries(parsed.data).filter(([key]) => !RUN_FIELD_NAMES.has(key)),
  );
  const isResume = isNonEmptyString(input.resumeQueryId);
  const request = isResume ? { query: {} } : definition.buildQuery(fields);

  if ('refusal' in request) {
    return fail(`${request.refusal} Nothing was fetched.`);
  }

  const result = await sourcingService.runQuery({
    toolName: name,
    reader,
    ...(!isResume && request),
    ...(isResume && { resumeQueryId: input.resumeQueryId }),
    ...(input.want !== undefined && { want: input.want }),
    ...(input.maxPages !== undefined && { maxPages: input.maxPages }),
    ...(input.savePasses !== undefined && { savePasses: input.savePasses }),
    ...(input.maxUsd !== undefined && { maxUsd: input.maxUsd }),
    ...(input.rationale !== undefined && { rationale: input.rationale }),
    // The model sometimes writes the label as HTML ("Tiles &amp; Ceramics")
    ...(input.tier !== undefined && {
      tier: input.tier.replace(/&amp;/gi, '&'),
    }),
    context: {
      workspaceId: context.workspaceId,
      projectId: input.projectId?.trim() || context.projectId,
      threadId: context.threadId,
      userId: context.userId,
      ...(context.workspaceMemberId !== undefined && {
        workspaceMemberId: context.workspaceMemberId,
      }),
    },
  });
  // The agent resumes by queryId; the cursor is long and easy to garble
  const { cursor: _cursor, ...visible } = result;
  const error = typeof visible.error === 'string' ? visible.error : undefined;

  return {
    success: error === undefined,
    message:
      error === undefined
        ? `${name}: ${String(visible.newRows ?? 0)} new rows over ${String(visible.pagesFetched ?? 0)} page(s), stopped: ${String(visible.stopReason ?? 'n/a')}`
        : `${name} did not run`,
    result: visible,
    ...(error !== undefined && { error }),
  };
};
