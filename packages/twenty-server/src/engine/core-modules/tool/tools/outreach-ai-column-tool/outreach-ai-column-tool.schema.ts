import { z } from 'zod';

const tabSchema = z
  .enum(['people', 'companies'])
  .default('people')
  .describe(
    "The project table tab. Default people (also for questions about those people's companies). companies only when the user is on the Companies tab.",
  );

const OPERATORS = [
  'contains',
  'notContains',
  'equals',
  'empty',
  'notEmpty',
  'greaterThan',
  'greaterThanOrEqual',
  'lessThan',
  'lessThanOrEqual',
] as const;

type OperatorName = (typeof OPERATORS)[number];

const tableFilterSchema = z.union([
  z.object({
    columnId: z.string(),
    kind: z.literal('values'),
    values: z.array(z.string()),
  }),
  z.object({
    columnId: z.string(),
    kind: z.literal('condition'),
    operator: z.enum(OPERATORS),
    value: z.string(),
  }),
]);

// Models write the conventional shapes first: `{ field, order }` and
// `{ employees: { gte: 500 } }`. Accepting them, instead of only the canonical
// array forms, keeps a correct intent from turning into a validation error.
export const predicateToCondition = (
  predicate: Record<string, unknown>,
): Array<z.infer<typeof tableFilterSchema>> => {
  const operatorByKey: Record<string, OperatorName> = {
    gt: 'greaterThan',
    gte: 'greaterThanOrEqual',
    lt: 'lessThan',
    lte: 'lessThanOrEqual',
    eq: 'equals',
    equals: 'equals',
    contains: 'contains',
    like: 'contains',
    ilike: 'contains',
    empty: 'empty',
    exists: 'notEmpty',
    notEmpty: 'notEmpty',
  };
  const conditions: Array<z.infer<typeof tableFilterSchema>> = [];

  for (const [columnId, value] of Object.entries(predicate)) {
    const predicates =
      value !== null && typeof value === 'object' && !Array.isArray(value)
        ? Object.entries(value as Record<string, unknown>)
        : ([['eq', value]] as Array<[string, unknown]>);

    for (const [operatorKey, operand] of predicates) {
      const operator = operatorByKey[operatorKey];

      if (!operator) {
        continue;
      }

      conditions.push({
        columnId,
        kind: 'condition',
        operator,
        value: typeof operand === 'string' ? operand : String(operand ?? ''),
      });
    }
  }

  return conditions;
};

const flexibleFilterSchema = z
  .union([z.array(tableFilterSchema), z.record(z.string(), z.unknown())])
  .transform((value) =>
    Array.isArray(value) ? value : (predicateToCondition(value) ?? []),
  );

const sortEntrySchema = z
  .object({
    columnId: z.string().min(1).optional(),
    field: z.string().min(1).optional(),
    direction: z.enum(['asc', 'desc']).optional(),
    order: z.enum(['asc', 'desc']).optional(),
  })
  .transform((entry) => ({
    columnId: (entry.columnId ?? entry.field) as string,
    direction: entry.direction ?? entry.order ?? ('desc' as const),
  }))
  .refine(
    (entry) => typeof entry.columnId === 'string' && entry.columnId.length > 0,
    {
      message: 'each sort needs columnId (or field)',
    },
  );

const flexibleSortSchema = z
  .union([z.array(sortEntrySchema), sortEntrySchema])
  .transform((value) => (Array.isArray(value) ? value : [value]));

// The two named tools fix the tab, so their schema drops the argument: a
// model that sees `tab` on read_project_people will try to pass it.
const readProjectTabFields = {
  projectId: z
    .string()
    .describe('Project id from the outreachCommand browsing context'),
  limit: z
    .number()
    .int()
    .min(1)
    .max(50)
    .default(10)
    .describe('Rows to return (max 50). Keep small.'),
  cursor: z
    .string()
    .optional()
    .describe('nextCursor from the previous page, to continue'),
  summarize: z
    .array(z.string())
    .max(12)
    .optional()
    .describe(
      'Column keys (otherFields keys such as brandCategory, or name, domain, industry, employees) to summarize over ALL rows (or only those passing onlyViewMatches and filter): yes/no and label columns return value counts, number columns return count, min, quartiles and max. Use this to count and to choose a cut-off instead of paging rows.',
    ),
  onlyViewMatches: z
    .boolean()
    .optional()
    .describe(
      'Only rows that match the filters of the view currently applied to the table. Applies to rows, filter, groupBy and summarize.',
    ),
  includeRejected: z
    .boolean()
    .optional()
    .describe(
      'Include rows a sourcing run rejected (otherFields.sourcingStage "rejected", with the reason in sourcingRejectedBy). Default false.',
    ),
  filter: flexibleFilterSchema
    .optional()
    .describe(
      'Row predicates, all must match. Either the apply_table_view array of { columnId, kind: "condition", operator, value }, or the shorthand { employees: { gte: 500 }, industry: { contains: "pharma" } }. Keys are an otherFields key (finalState, turnover) or a built-in column (name, title, company, location, domain, industry, employees). Operators: eq/equals, contains/ilike, gt, gte, lt, lte, empty, notEmpty. Yes/no columns compare as "Yes" / "No". total stays the whole tab; matchCount is the rows that pass.',
    ),
  fields: z
    .array(z.string().min(1))
    .min(1)
    .max(12)
    .optional()
    .describe(
      'Return only these keys on each row (plus id), instead of the whole row with every otherFields value.',
    ),
  groupBy: z
    .array(z.string().min(1))
    .min(1)
    .max(2)
    .optional()
    .describe(
      'One or two column keys: returns the row count per value, or per value pair (for example ["finalState", "rung"]), over every row that passes onlyViewMatches and filter. Rows are left out unless fields is also passed.',
    ),
  sort: flexibleSortSchema
    .optional()
    .describe(
      'Order the rows before limit, so "top 10 by headcount" is a sort, not a page-through. Write { field: "employees", order: "desc" } (or columnId/direction, or an array of up to two). A key is an otherFields key (employees, turnover, fitmentScore) or a built-in column (name, title, company, location, industry, employees). Numbers compare as numbers; a row with no value sorts last. Applies to rows only, not to groupBy or summarize.',
    ),
};

// The REST route and the legacy tool still take the tab as an argument.
export const GetOutreachTabInputZodSchema = z.object({
  ...readProjectTabFields,
  tab: tabSchema,
});

export type GetOutreachTabInput = z.infer<typeof GetOutreachTabInputZodSchema>;

export const ReadProjectPeopleInputZodSchema = z.object(readProjectTabFields);

export const ReadProjectCompaniesInputZodSchema =
  z.object(readProjectTabFields);

export type ReadProjectTabInput = z.infer<
  typeof ReadProjectPeopleInputZodSchema
>;

const fieldSchema = z.object({
  name: z
    .string()
    .regex(/^[a-zA-Z][a-zA-Z0-9]*$/)
    .describe('Column key, camelCase, unique in the project (e.g. isCeo)'),
  type: z
    .enum(['boolean', 'enum', 'text', 'number', 'integer'])
    .describe(
      'boolean for yes/no, enum for one of a fixed list, integer for counts (employees), number for money or ratios, text only for free text',
    ),
  description: z.string().optional(),
  enumValues: z.array(z.string()).optional(),
});

export const OutreachAiColumnFilterZodSchema = z.object({
  name: z.string().min(1).describe('Column label shown in the table header'),
  prompt: z
    .string()
    .min(1)
    .describe('What a yes / the right answer looks like, in plain language'),
  selectedModel: z
    .string()
    .describe(
      'decisions (boolean filters from fields on the row), deepseek (default chat), deepseekwebsearch (web search: revenue, headcount), or an OpenRouter model id such as openai/gpt-6-luna',
    ),
  fields: z.array(fieldSchema).min(1).max(4),
  selectedMetadataFields: z
    .array(z.string())
    .describe(
      'Row fields the model may see. People: name, jobTitle, headline, companyName, location. Companies: name, domain, industry, size, employees',
    ),
});

const fitmentCriterionSchema = z.object({
  key: z
    .string()
    .regex(/^[a-zA-Z][a-zA-Z0-9]*$/)
    .describe(
      'Column key, camelCase, unique among the criteria (e.g. isPlantHead)',
    ),
  description: z
    .string()
    .min(3)
    .describe(
      'What passing means, in plain words and in the user\'s terms (e.g. "currently leads a team of 20 or more")',
    ),
  mustHave: z
    .boolean()
    .default(true)
    .describe(
      'true: a fail rejects the row. false: nice-to-have, it only moves the score.',
    ),
  weight: z
    .number()
    .int()
    .min(1)
    .max(10)
    .default(1)
    .describe('How much the criterion counts toward the score'),
});

export const OutreachAiColumnFitmentZodSchema = z.object({
  stage: z
    .enum(['snapshot', 'profile'])
    .describe(
      'snapshot: the rows hold only what a search previews, so criteria they cannot answer come back unknown (go to a profile fetch). profile: the rows hold the full profile, so an unknown must-have is a question for the candidate.',
    ),
  criteria: z.array(fitmentCriterionSchema).min(1).max(8),
  request: z
    .string()
    .optional()
    .describe("The user's request in their own words, for context"),
});

export type OutreachAiColumnFitmentInput = z.infer<
  typeof OutreachAiColumnFitmentZodSchema
>;

export const PreviewOutreachAiColumnInputZodSchema = z
  .object({
    projectId: z.string(),
    tab: tabSchema,
    description: z
      .string()
      .min(3)
      .optional()
      .describe(
        'The user\'s request in their own words (e.g. "revenue of each company"). The server designs the typed columns, the prompt, the input fields and the model from it. Prefer this.',
      ),
    filter: OutreachAiColumnFilterZodSchema.optional().describe(
      'Only when the user asks for a specific column design: overrides the designed one.',
    ),
    fitment: OutreachAiColumnFitmentZodSchema.optional().describe(
      "Score the rows against the user's criteria: pass, fail or unknown per criterion, then a score and an outcome computed in code against the server's fitment threshold. Use instead of description for sourcing a list. Needs no design call.",
    ),
    rowLimit: z.number().int().min(1).max(10).default(10),
    rowIds: z
      .array(z.string().min(1))
      .max(5000)
      .optional()
      .describe(
        'Only these row ids, and the run made from this preview keeps to them. For everyone who passed use rowScope passed instead.',
      ),
    rowScope: z
      .enum(['passed', 'chat_upserts', 'unfilled', 'all'])
      .optional()
      .describe(
        'passed: only the people who passed, and the run made from this preview keeps to them. chat_upserts: only rows this chat upserted. unfilled/all, or no scope: the whole tab, rejected people included.',
      ),
  })
  .refine(
    (input) =>
      input.description !== undefined ||
      input.filter !== undefined ||
      input.fitment !== undefined,
    {
      message: 'Pass fitment (sourcing), description (preferred) or filter',
    },
  );

export type PreviewOutreachAiColumnInput = z.infer<
  typeof PreviewOutreachAiColumnInputZodSchema
>;

// A run is a background job; the tool waits for it so the agent does not spend
// a model step per check. Every extra step re-reads the whole conversation.
export const AI_COLUMN_DEFAULT_RUN_WAIT_SECONDS = 150;
export const AI_COLUMN_DEFAULT_STATUS_WAIT_SECONDS = 120;
export const AI_COLUMN_MAX_WAIT_SECONDS = 240;

const waitSecondsSchema = (defaultSeconds: number) =>
  z
    .number()
    .int()
    .min(0)
    .max(AI_COLUMN_MAX_WAIT_SECONDS)
    .default(defaultSeconds)
    .describe(
      `Seconds to wait for the run to finish before answering (default ${defaultSeconds}, max ${AI_COLUMN_MAX_WAIT_SECONDS}). The call returns as soon as the run is done. 0 answers at once.`,
    );

export const RunOutreachAiColumnInputZodSchema = z.object({
  projectId: z.string(),
  waitSeconds: waitSecondsSchema(AI_COLUMN_DEFAULT_RUN_WAIT_SECONDS),
  approvedCostUsd: z
    .number()
    .min(0)
    .optional()
    .describe(
      'The most the user approved for this run, in USD. Needed only when the preview says needsApproval; pass the amount they agreed to (or the enrichment cap they approved once for the whole list build).',
    ),
  tab: tabSchema,
  previewId: z
    .string()
    .describe('previewId from preview_ai_column. Only after user confirmed.'),
  rerunAll: z
    .boolean()
    .optional()
    .describe(
      'Default false: rows that already have the column are skipped, so calling again retries only failed rows. true recomputes every row.',
    ),
  onlyViewMatches: z
    .boolean()
    .optional()
    .describe(
      'true runs only the rows that match the filters of the view currently applied to the project table (apply_table_view), so rows an earlier filter already ruled out are not paid for. Default false: every row.',
    ),
  // Caps how many still-unfilled rows (in table order) are touched. Omit only
  // for an explicit full run.
  rowLimit: z
    .number()
    .int()
    .min(1)
    .max(100)
    .optional()
    .describe(
      'Only process the first N unfilled rows of the selection (table order; already-filled rows are skipped before the cap). Use for tests / "first N" / regenerate-N. Omit ONLY when the user explicitly asked to run for all rows. With rerunAll, first N of the selection including filled.',
    ),
  rowIds: z
    .array(z.string().min(1))
    .max(5000)
    .optional()
    .describe(
      'Only these row ids (after view filter). Leave it out when the preview was made on rowIds or rowScope passed: the run keeps to those rows.',
    ),
  rowScope: z
    .enum(['passed', 'chat_upserts', 'unfilled', 'all'])
    .optional()
    .describe(
      'Leave it out to keep the rows of the preview. passed: only the people who passed. chat_upserts: only rows this chat upserted (server-remembered). unfilled: every still-empty row on the tab, rejected people included (default when the preview was not limited). all: every row in scope; pair with rerunAll to re-score filled ones.',
    ),
});

export type RunOutreachAiColumnInput = z.infer<
  typeof RunOutreachAiColumnInputZodSchema
>;

export const AiColumnRunIdInputZodSchema = z.object({
  runId: z.string().describe('runId returned by run_ai_column'),
});

export const GetAiColumnRunStatusInputZodSchema =
  AiColumnRunIdInputZodSchema.extend({
    waitSeconds: waitSecondsSchema(AI_COLUMN_DEFAULT_STATUS_WAIT_SECONDS),
  });

export const GenerateOutreachTableViewInputZodSchema = z.object({
  projectId: z.string(),
  tab: tabSchema,
  description: z
    .string()
    .min(3)
    .describe(
      'The user\'s request in their own words (for example "show only the CEOs of companies over 500 employees, biggest first"). The server decides whether a filter and/or a sort is needed at all.',
    ),
});

export const ApplyOutreachTableViewInputZodSchema = z.object({
  projectId: z.string(),
  tab: tabSchema,
  filters: z
    .array(tableFilterSchema)
    .default([])
    .describe('Filters from generate_table_view, passed unchanged'),
  sort: z
    .object({
      columnId: z.string(),
      direction: z.enum(['asc', 'desc']),
    })
    .nullable()
    .optional()
    .describe('Sort from generate_table_view, passed unchanged'),
  summary: z.string().optional(),
  clear: z
    .boolean()
    .optional()
    .describe('true removes every filter and the sort'),
});

export const RemoveOutreachAiColumnInputZodSchema = z.object({
  projectId: z
    .string()
    .describe('Project id from the outreach browsing context'),
  tab: tabSchema,
  columnKeys: z
    .array(z.string().min(1))
    .min(1)
    .describe(
      'AI column keys to remove from every tab row (value + aiColumns meta). Use keys from read_project_people.aiColumns.',
    ),
});

export type RemoveOutreachAiColumnInput = z.infer<
  typeof RemoveOutreachAiColumnInputZodSchema
>;

export const UndoChatOutreachInputZodSchema = z.object({
  threadId: z
    .string()
    .uuid()
    .optional()
    .describe(
      'Ask AI chat thread id to revert. Defaults to the current chat thread when omitted.',
    ),
});

export type UndoChatOutreachInput = z.infer<
  typeof UndoChatOutreachInputZodSchema
>;
