import { type WebSearchProviderId } from 'src/engine/core-modules/arx-web-search/utils/web-search-provider-chain.util';

// Model-independent contract of the AI filter node.
//
// Input : records (people or companies) + a FilterSpec.
// Output: one RecordVerdict per record, always in this shape, whatever model
//         answered. Each model adapter (decisions, OpenAI) only has to translate its
//         own request/response format to and from this contract; everything
//         downstream (kept / rejected / failed, the workflow variables) reads
//         the contract, so changing the model never changes the node's outputs.

// number: money, ratios. integer: counts (employees). Both may be null when the
// model finds no credible figure.
export type FilterFieldType =
  | 'boolean'
  | 'enum'
  | 'text'
  | 'number'
  | 'integer';

export type FilterFieldSpec = {
  name: string;
  type: FilterFieldType;
  description?: string;
  enumValues?: string[];
  // Optional fields enrich the verdict (e.g. a reason) when the model can
  // produce them. They never decide keep/reject and never cause a failure, so
  // a model that cannot answer them (decisions models answer only boolean/enum) is still
  // a valid engine for the filter.
  optional?: boolean;
  // Text fields only: the longest answer the model may give. Default 20.
  maxWords?: number;
};

export type FilterSubject = 'person' | 'company' | 'record';

export type FilterSpec = {
  // Pays for the model calls
  workspaceId: string;
  name: string;
  subject: FilterSubject;
  // What a good record looks like: the campaign's definition of "keep".
  criteria: string;
  // Runtime facts about the workspace / project (ICP titles, locations, what
  // is sold). Appended to the criteria, never required.
  context?: string;
  fields: FilterFieldSpec[];
  // The yes/no field that decides keep / reject. Omit it for an enrichment
  // column: the record is answered, never kept or rejected.
  keepField?: string;
  model: string;
  metadataFields: string[];
  // Records per model call on batch-capable models. 1 disables batching.
  batchSize?: number;
  // Concurrent model calls.
  concurrency?: number;
  // Look the answer up on the web (OpenAI web search). One record per call.
  webSearch?: boolean;
  // An enum answer may be "unknown" instead of forcing a bucket.
  allowUnknown?: boolean;
  // Probability at which a decision yes/no answer counts as yes. A fitment judgement
  // passes the server's fitment threshold; omit it for an ordinary column.
  probabilityThreshold?: number;
  // Per-field bars, for a judgement whose questions cost different amounts to
  // get wrong (a missed fit vs a wrong "fake profile"). Wins over
  // probabilityThreshold for the fields it names.
  probabilityThresholds?: Record<string, number>;
  // How long a reasoning model on OpenRouter thinks before answering. Omit for
  // the model's own default.
  reasoningEffort?: 'low' | 'medium' | 'high';
  // Ask OpenRouter to cache the system prompt, which every batch of a run
  // repeats. Only the records are then paid at the full input price.
  cacheSystemPrompt?: boolean;
};

export type FilterAnswerValue = boolean | string | number;

export type RecordVerdict = {
  id: string;
  // answered: every required field was valid. failed: the model gave no usable
  // answer. A failed record is neither kept nor rejected.
  status: 'answered' | 'failed';
  answers: Record<string, FilterAnswerValue>;
  keep: boolean | null;
  reason?: string;
  error?: string;
};

export type FilterRunStats = {
  engine: 'decisions' | 'openai';
  model: string;
  calls: number;
  retriedRecords: number;
  durationMs: number;
  // Summed from the OpenAI usage block; decisions models report none here.
  inputTokens: number;
  // The part of inputTokens the provider read from its cache
  cachedInputTokens?: number;
  outputTokens: number;
  webSearchCalls: number;
  // Cheap search lookups (Perplexity / Google SERP) that replaced a paid web search call
  groundedSearches: number;
  groundedSearchCostUsd: number;
  // Web lookups answered per provider of the chain, to report which one ran
  webSearchProviders: Partial<Record<WebSearchProviderId, number>>;
  // What OpenRouter reported charging, summed over the calls
  billedCostUsd: number;
  // The billed cost when OpenRouter reports one, else estimated from list
  // prices. null for decisions, which the gateway bills.
  estimatedCostUsd: number | null;
};

const TRUE_WORDS = new Set(['true', 'yes', 'y', '1']);
const FALSE_WORDS = new Set(['false', 'no', 'n', '0']);

const coerceBoolean = (value: unknown): boolean | null => {
  if (typeof value === 'boolean') {
    return value;
  }

  if (typeof value === 'string') {
    const word = value.trim().toLowerCase();

    if (TRUE_WORDS.has(word)) {
      return true;
    }

    if (FALSE_WORDS.has(word)) {
      return false;
    }
  }

  return null;
};

const coerceNumber = (value: unknown, integer: boolean): number | null => {
  const parsed =
    typeof value === 'number'
      ? value
      : typeof value === 'string'
        ? Number.parseFloat(value.replace(/,/g, ''))
        : Number.NaN;

  if (!Number.isFinite(parsed)) {
    return null;
  }

  return integer ? Math.round(parsed) : parsed;
};

const coerceEnum = (
  value: unknown,
  enumValues: string[],
  allowUnknown = false,
): string | null => {
  if (typeof value !== 'string') {
    return null;
  }

  const wanted = value.trim().toLowerCase();

  if (allowUnknown && wanted === 'unknown') {
    return 'unknown';
  }

  return (
    enumValues.find((candidate) => candidate.toLowerCase() === wanted) ?? null
  );
};

// Only decisions are required. Free text and numbers are enrichment: a record
// whose figure could not be found is still answered (the value is just empty).
export const isRequiredField = (field: FilterFieldSpec): boolean =>
  field.optional !== true &&
  (field.type === 'boolean' || field.type === 'enum');

export const getRequiredFields = (
  fields: FilterFieldSpec[],
): FilterFieldSpec[] => fields.filter(isRequiredField);

export const getReasonFieldName = (
  fields: FilterFieldSpec[],
): string | undefined =>
  fields.find(
    (field) =>
      field.type === 'text' &&
      ['reason', 'rationale', 'explanation'].includes(field.name.toLowerCase()),
  )?.name;

// Turns whatever a model returned into a verdict. A required field that is
// missing or outside its allowed values makes the record `failed`; it is never
// defaulted to false, because that would silently reject a good record.
export const buildVerdict = ({
  id,
  raw,
  spec,
}: {
  id: string;
  raw: Record<string, unknown> | null | undefined;
  spec: Pick<FilterSpec, 'fields' | 'keepField' | 'allowUnknown'>;
}): RecordVerdict => {
  if (raw === null || raw === undefined || typeof raw !== 'object') {
    return {
      id,
      status: 'failed',
      answers: {},
      keep: null,
      error: 'No answer from the filter model',
    };
  }

  const answers: Record<string, FilterAnswerValue> = {};
  const problems: string[] = [];

  for (const field of spec.fields) {
    const rawValue = raw[field.name];

    if (field.type === 'boolean') {
      const value = coerceBoolean(rawValue);

      if (value === null) {
        if (isRequiredField(field)) {
          problems.push(`"${field.name}" is not a boolean`);
        }
        continue;
      }

      answers[field.name] = value;
      continue;
    }

    if (field.type === 'enum') {
      const value = coerceEnum(
        rawValue,
        field.enumValues ?? [],
        spec.allowUnknown === true,
      );

      if (value === null) {
        if (isRequiredField(field)) {
          problems.push(
            `"${field.name}" is not one of ${(field.enumValues ?? []).join('|')}`,
          );
        }
        continue;
      }

      answers[field.name] = value;
      continue;
    }

    if (field.type === 'number' || field.type === 'integer') {
      const value = coerceNumber(rawValue, field.type === 'integer');

      if (value !== null) {
        answers[field.name] = value;
      }

      continue;
    }

    if (typeof rawValue === 'string' && rawValue.trim() !== '') {
      answers[field.name] = rawValue.trim();
    }
  }

  const keepAnswer =
    spec.keepField === undefined ? undefined : answers[spec.keepField];

  if (
    problems.length > 0 ||
    (spec.keepField !== undefined && typeof keepAnswer !== 'boolean')
  ) {
    return {
      id,
      status: 'failed',
      answers,
      keep: null,
      error:
        problems.length > 0
          ? `Invalid answer: ${problems.join('; ')}`
          : `Missing keep answer "${spec.keepField}"`,
    };
  }

  const reasonField = getReasonFieldName(spec.fields);
  const reason = reasonField ? answers[reasonField] : undefined;

  return {
    id,
    status: 'answered',
    answers,
    keep: typeof keepAnswer === 'boolean' ? keepAnswer : null,
    ...(typeof reason === 'string' ? { reason } : {}),
  };
};

export const failedVerdict = (id: string, error: string): RecordVerdict => ({
  id,
  status: 'failed',
  answers: {},
  keep: null,
  error,
});
