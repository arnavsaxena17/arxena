import { Injectable, Logger, Optional } from '@nestjs/common';

import { createHash } from 'crypto';

import { Sema } from 'async-sema';
import { OpenAI } from 'openai';

import { InjectCacheStorage } from 'src/engine/core-modules/cache-storage/decorators/cache-storage.decorator';
import { CacheStorageService } from 'src/engine/core-modules/cache-storage/services/cache-storage.service';
import { CacheStorageNamespace } from 'src/engine/core-modules/cache-storage/types/cache-storage-namespace.enum';
import { ArxWebSearchService } from 'src/engine/core-modules/arx-web-search/arx-web-search.service';
import {
  resolveProviderConcurrency,
  resolveSonarSpillMs,
  resolveWebSearchProviderChain,
  type WebSearchProviderId,
} from 'src/engine/core-modules/arx-web-search/utils/web-search-provider-chain.util';
import {
  buildVerdict,
  failedVerdict,
  getRequiredFields,
  type FilterFieldSpec,
  type FilterRunStats,
  type FilterSpec,
  type RecordVerdict,
} from 'src/engine/core-modules/judge/ai-filter-engine/ai-filter-contract';
import {
  buildFilterSystemPrompt,
  buildInstructions,
  buildRecordText,
  enumOptionsOf,
  repeatPromptForCache,
} from 'src/engine/core-modules/judge/ai-filter-engine/ai-filter-prompt';
import {
  buildEmployerFactsPrompt,
  EMPLOYER_FACTS_CACHE_PREFIX,
  EMPLOYERS_PER_CALL,
  employerFactsModel,
  isEmployerFactsOn,
  isRealEmployerName,
  KNOWN_EMPLOYER_TTL_MS,
  normalizeEmployerName,
  parseEmployerFacts,
  UNKNOWN_EMPLOYER,
  UNKNOWN_EMPLOYER_TTL_MS,
} from 'src/engine/core-modules/judge/ai-filter-engine/employer-facts.util';
import { DecisionsService } from 'src/engine/metadata-modules/ai/ai-decisions/services/decisions.service';
import { isDecisionModelId } from 'src/engine/metadata-modules/ai/ai-decisions/utils/is-decision-model-id.util';
import { mapDecisionAnswersToRecord } from 'src/engine/metadata-modules/ai/ai-decisions/utils/map-decision-answers-to-record.util';
import { type DecisionQuestions } from 'src/engine/metadata-modules/ai/ai-decisions/types/decision.type';

export type FilterRecord = { id: string } & Record<string, unknown>;

export const DEFAULT_FILTER_CONCURRENCY = 20;
export const DEFAULT_FILTER_BATCH_SIZE = 10;
const MAX_CONCURRENCY = 100;
const MAX_BATCH_SIZE = 25;
const OPENAI_ATTEMPTS = 4;
// OpenRouter holds credit for the longest answer a call may give. Without a
// limit that is the model's 65,536 tokens, and a few calls at once use up a
// small balance they will never spend
const OPENROUTER_MAX_ANSWER_TOKENS = 16_000;
// Default non-web chat model (OpenRouter). Web-search columns still use
// gpt-6-luna on OpenAI for the Responses API web_search tool.
const OPENAI_FALLBACK_MODEL = 'deepseek/deepseek-v4.1-flash-1214';
const OPENROUTER_BASE_URL = 'https://openrouter.ai/api/v1';
// Rows in flight for a web lookup. Each provider has its own, lower limit, so
// this only has to be wide enough to keep every provider of the chain busy.
const DEFAULT_WEB_CONCURRENCY = 32;
const WEB_SEARCH_CALL_USD = 0.025;

// USD per 1M tokens (input, output).
// What OpenRouter charged for one call. Its usage block carries the cost; the
// OpenAI types do not know the field
const billedCostOf = (usage: unknown): number => {
  const cost = (usage as { cost?: unknown } | null | undefined)?.cost;

  return typeof cost === 'number' && Number.isFinite(cost) ? cost : 0;
};

const PRICE_PER_MILLION_TOKENS: Record<string, [number, number]> = {
  'gpt-6-luna': [0.15, 0.6],
  'gpt-4o': [2.5, 10],
  'deepseek/deepseek-v4.1-flash-1214': [0.08, 0.1],
};

// The workspace's fast model, from the environment, for aliases that used to
// hardcode an OpenAI model this key may not have
const resolveFastChatModel = (): string => {
  const configured = (process.env.AI_MODELS_DEFAULT_FAST ?? '')
    .split(',')
    .map((entry) => entry.trim())
    .filter((entry) => entry.length > 0)[0];

  return (configured ?? OPENAI_FALLBACK_MODEL).replace(/^openrouter\//, '');
};

const OPENAI_MODEL_ALIASES: Record<string, string> = {
  gpt35turbo: 'gpt-3.5-turbo',
  gpt51chatlatest: 'gpt-6-luna',
  gpt54mini: 'gpt-5.4-mini',
  gpt4o: 'gpt-4o',
  gpt6luna: OPENAI_FALLBACK_MODEL,
  deepseek: OPENAI_FALLBACK_MODEL,
  'deepseek-v4-flash-0731': OPENAI_FALLBACK_MODEL,
};

// A provider/model slug (deepseek/…, google/gemini-…) is an OpenRouter id;
// a bare OpenAI id (gpt-…) goes to OpenAI
const usesOpenRouter = (model: string): boolean =>
  model.includes('/') || model === 'deepseek';

// The mark makes Gemini and Claude cache the system prompt; other models cache
// on their own or ignore it. The session id keeps a run's calls on one
// provider, since caches are not shared.
const buildCachedSystemPrompt = (system: string) => ({
  message: {
    role: 'system' as const,
    content: [
      {
        type: 'text' as const,
        text: system,
        cache_control: { type: 'ephemeral' },
      },
    ],
  },
  sessionId: createHash('sha256').update(system).digest('hex'),
});

const clamp = (value: number | undefined, fallback: number, max: number) =>
  typeof value === 'number' && Number.isFinite(value) && value >= 1
    ? Math.min(Math.floor(value), max)
    : fallback;

// An extraction counts as answered when at least one field holds a real value;
// all-empty output means the SERP evidence did not contain the answer.
const hasSubstantiveAnswer = (content: string): boolean => {
  try {
    const parsed = JSON.parse(content) as {
      results?: Array<Record<string, unknown>>;
    };

    return (parsed.results ?? []).some((result) =>
      Object.entries(result).some(
        ([key, value]) =>
          key !== 'id' &&
          (typeof value === 'boolean' ||
            typeof value === 'number' ||
            (typeof value === 'string' &&
              value.trim() !== '' &&
              value.trim().toLowerCase() !== 'unknown')),
      ),
    );
  } catch {
    return false;
  }
};

// OpenRouter holds back credit for calls still running: with a low balance it
// refuses the next one until those settle, so waiting does help
const isInFlightCreditError = (error: unknown): boolean =>
  (error as { status?: number } | null)?.status === 402 &&
  error instanceof Error &&
  /in-flight/i.test(error.message);

// A drained OpenAI balance answers 429 too, but waiting never helps.
export const isQuotaExhaustedError = (error: unknown): boolean => {
  const code = (error as { code?: string } | null)?.code;
  const status = (error as { status?: number } | null)?.status;

  if (status === 402) {
    return !isInFlightCreditError(error);
  }

  return code === 'insufficient_quota' || code === 'credit_balance_exhausted';
};

const isRetryable = (error: unknown): boolean => {
  if (isQuotaExhaustedError(error)) {
    return false;
  }

  const status = (error as { status?: number } | null)?.status;

  return (
    status === 429 ||
    isInFlightCreditError(error) ||
    (typeof status === 'number' && status >= 500) ||
    status === undefined
  );
};

const isRateLimit = (error: unknown): boolean =>
  (error as { status?: number } | null)?.status === 429 ||
  isInFlightCreditError(error);

const sleep = (milliseconds: number) =>
  new Promise((resolve) => setTimeout(resolve, milliseconds));

@Injectable()
export class AiFilterEngineService {
  private readonly logger = new Logger(AiFilterEngineService.name);
  private openAiClient: OpenAI | null = null;
  private openRouterClient: OpenAI | null = null;
  private readonly providerLimiters = new Map<WebSearchProviderId, Sema>();

  constructor(
    private readonly decisionsService: DecisionsService,
    // Cheap Google-SERP lookup used before the paid OpenAI web search tool
    @Optional()
    private readonly arxWebSearchService?: ArxWebSearchService,
    // Keeps employer facts between searches; without it each search asks again
    @Optional()
    @InjectCacheStorage(CacheStorageNamespace.EngineOutreachCommand)
    private readonly cache?: CacheStorageService,
  ) {}

  // What each employer makes, by the name as given, looked up once per
  // employer and cached. Employers the model does not know map to
  // UNKNOWN_EMPLOYER; a failed lookup leaves them out, so the caller reads the
  // person exactly as it did before.
  async describeEmployers(names: string[]): Promise<Map<string, string>> {
    const nameByKey = new Map<string, string>();

    for (const name of names) {
      const key = normalizeEmployerName(name);

      if (isRealEmployerName(name) && key !== '' && !nameByKey.has(key)) {
        nameByKey.set(key, name.trim());
      }
    }

    if (
      !isEmployerFactsOn() ||
      !process.env.OPENROUTER_API_KEY?.trim() ||
      nameByKey.size === 0
    ) {
      return new Map();
    }

    const keys = [...nameByKey.keys()];
    const cached = this.cache
      ? await this.cache
          .mget<string>(keys.map((key) => EMPLOYER_FACTS_CACHE_PREFIX + key))
          .catch(() => [])
      : [];
    const factByKey = new Map<string, string>();

    keys.forEach((key, index) => {
      if (typeof cached[index] === 'string' && cached[index] !== '') {
        factByKey.set(key, cached[index]);
      }
    });

    const missing = keys.filter((key) => !factByKey.has(key));

    if (missing.length > 0) {
      const startedAt = Date.now();
      const batches: string[][] = [];

      for (let start = 0; start < missing.length; start += EMPLOYERS_PER_CALL) {
        batches.push(missing.slice(start, start + EMPLOYERS_PER_CALL));
      }

      // A whole-table rejudge can hold thousands of new employers
      const limiter = new Sema(6);

      await Promise.all(
        batches.map(async (batch) => {
          await limiter.acquire();
          const looked = await this.lookUpEmployers(
            batch.map((key) => nameByKey.get(key) ?? key),
          ).finally(() => limiter.release());

          batch.forEach((key) => {
            const fact = looked.get(nameByKey.get(key) ?? key);

            if (fact !== undefined) {
              factByKey.set(key, fact);
            }
          });
        }),
      );

      const entries = missing.flatMap((key) => {
        const fact = factByKey.get(key);

        return fact === undefined
          ? []
          : [
              {
                key: EMPLOYER_FACTS_CACHE_PREFIX + key,
                value: fact,
                ttl:
                  fact === UNKNOWN_EMPLOYER
                    ? UNKNOWN_EMPLOYER_TTL_MS
                    : KNOWN_EMPLOYER_TTL_MS,
              },
            ];
      });

      await this.cache?.mset(entries).catch((error) => {
        this.logger.warn(
          `Could not cache employer facts: ${error instanceof Error ? error.message : String(error)}`,
        );
      });

      this.logger.log(
        `Employer facts: ${keys.length - missing.length} cached, ${entries.length} of ${missing.length} looked up with ${employerFactsModel()} in ${Date.now() - startedAt} ms`,
      );
    }

    return new Map(
      names.flatMap((name) => {
        const fact = factByKey.get(normalizeEmployerName(name));

        return fact === undefined ? [] : [[name, fact] as const];
      }),
    );
  }

  private async lookUpEmployers(names: string[]): Promise<Map<string, string>> {
    try {
      const completion =
        await this.getOpenRouterClient().chat.completions.create(
          {
            model: employerFactsModel(),
            messages: [
              { role: 'user', content: buildEmployerFactsPrompt(names) },
            ],
            response_format: { type: 'json_object' },
            max_tokens: 4000,
            // OpenRouter's reasoning control; not in the OpenAI types
            ...({ reasoning: { effort: 'low' } } as Record<string, unknown>),
          },
          { timeout: 30_000 },
        );

      return parseEmployerFacts(
        completion.choices[0]?.message?.content ?? '',
        names,
      );
    } catch (error) {
      this.logger.warn(
        `Employer facts lookup failed for ${names.length} employers: ${error instanceof Error ? error.message : String(error)}`,
      );

      return new Map();
    }
  }

  // Decisions models only answer boolean / enum questions. A filter whose
  // required fields are all boolean / enum can use them; otherwise, or when
  // the decisions API has no key, the OpenAI adapter answers the same contract.
  resolveEngine(spec: FilterSpec): 'decisions' | 'openai' {
    const required = getRequiredFields(spec.fields);
    const decisionsCompatible =
      required.length > 0 &&
      required.every(
        (field) =>
          field.type === 'boolean' ||
          (field.type === 'enum' && (field.enumValues?.length ?? 0) >= 2),
      );

    return spec.webSearch !== true &&
      isDecisionModelId(spec.model) &&
      this.decisionsService.isConfigured() &&
      decisionsCompatible
      ? 'decisions'
      : 'openai';
  }

  async run(
    records: FilterRecord[],
    spec: FilterSpec,
  ): Promise<{ verdicts: RecordVerdict[]; stats: FilterRunStats }> {
    const startedAt = Date.now();
    const engine = this.resolveEngine(spec);
    const stats: FilterRunStats = {
      engine,
      model:
        engine === 'decisions'
          ? this.decisionsService.resolveWireModel(spec.model)
          : this.resolveOpenAiModel(spec.model),
      calls: 0,
      retriedRecords: 0,
      durationMs: 0,
      inputTokens: 0,
      outputTokens: 0,
      webSearchCalls: 0,
      groundedSearches: 0,
      groundedSearchCostUsd: 0,
      billedCostUsd: 0,
      webSearchProviders: {},
      estimatedCostUsd: null,
    };
    const semaphore = new Sema(
      clamp(
        spec.concurrency,
        spec.webSearch === true
          ? DEFAULT_WEB_CONCURRENCY
          : DEFAULT_FILTER_CONCURRENCY,
        MAX_CONCURRENCY,
      ),
    );
    const byId = new Map<string, RecordVerdict>();

    const guarded = async <TResult>(task: () => Promise<TResult>) => {
      await semaphore.acquire();

      try {
        return await task();
      } finally {
        semaphore.release();
      }
    };

    if (engine === 'decisions') {
      // A decision call takes a state and a set of questions, so several
      // records can share one call. Each record's questions are namespaced by
      // its id.
      const batchSize =
        spec.batchSize === undefined
          ? 1
          : clamp(spec.batchSize, 1, MAX_BATCH_SIZE);
      const batches: FilterRecord[][] = [];

      for (let index = 0; index < records.length; index += batchSize) {
        batches.push(records.slice(index, index + batchSize));
      }

      await Promise.all(
        batches.map((batch) =>
          guarded(async () => {
            stats.calls += 1;
            const answered = await this.askDecisionsBatch(batch, spec);

            for (const [id, verdict] of answered) {
              byId.set(id, verdict);
            }
          }),
        ),
      );
    } else {
      // A web lookup is about one entity, so it is never batched.
      const batchSize =
        spec.webSearch === true
          ? 1
          : clamp(spec.batchSize, DEFAULT_FILTER_BATCH_SIZE, MAX_BATCH_SIZE);
      const batches: FilterRecord[][] = [];

      for (let index = 0; index < records.length; index += batchSize) {
        batches.push(records.slice(index, index + batchSize));
      }

      await Promise.all(
        batches.map((batch) =>
          guarded(async () => {
            stats.calls += 1;
            const answered = await this.askOpenAiBatch(batch, spec, stats);

            for (const [id, verdict] of answered) {
              byId.set(id, verdict);
            }
          }),
        ),
      );

      // Records the batch call did not answer validly get one single-record
      // retry, so one bad row never costs the whole batch.
      // Exhausted credits fail every call the same way, so no retry.
      const retry = records.filter((record) => {
        const verdict = byId.get(record.id);

        return (
          verdict?.status !== 'answered' &&
          verdict?.error?.includes('credits are exhausted') !== true
        );
      });

      if (batchSize > 1 && retry.length > 0) {
        stats.retriedRecords = retry.length;

        await Promise.all(
          retry.map((record) =>
            guarded(async () => {
              stats.calls += 1;
              const answered = await this.askOpenAiBatch([record], spec, stats);
              const verdict = answered.get(record.id);

              if (verdict) {
                byId.set(record.id, verdict);
              }
            }),
          ),
        );
      }
    }

    stats.durationMs = Date.now() - startedAt;
    // OpenRouter says what it charged for each call; the price table only
    // covers models that do not
    stats.estimatedCostUsd =
      engine === 'decisions'
        ? null
        : stats.billedCostUsd > 0
          ? Number(
              (stats.billedCostUsd + stats.groundedSearchCostUsd).toFixed(6),
            )
          : this.estimateCostUsd(stats);

    return {
      verdicts: records.map(
        (record) =>
          byId.get(record.id) ??
          failedVerdict(record.id, 'No answer from the filter model'),
      ),
      stats,
    };
  }

  protected getOpenAiClient(): OpenAI {
    if (!this.openAiClient) {
      const apiKey = process.env.OPENAI_API_KEY?.trim();

      if (!apiKey) {
        throw new Error('OPENAI_API_KEY is required for the AI filter.');
      }

      this.openAiClient = new OpenAI({ apiKey });
    }

    return this.openAiClient;
  }

  private getOpenRouterClient(): OpenAI {
    if (!this.openRouterClient) {
      const apiKey = process.env.OPENROUTER_API_KEY?.trim();

      if (!apiKey) {
        throw new Error(
          'OPENROUTER_API_KEY is required for DeepSeek AI column runs.',
        );
      }

      this.openRouterClient = new OpenAI({
        apiKey,
        baseURL: OPENROUTER_BASE_URL,
      });
    }

    return this.openRouterClient;
  }

  private getChatClient(model: string): OpenAI {
    return usesOpenRouter(model)
      ? this.getOpenRouterClient()
      : this.getOpenAiClient();
  }

  private resolveOpenAiModel(model: string): string {
    if (isDecisionModelId(model)) {
      return OPENAI_FALLBACK_MODEL;
    }

    // The web-search column alias used to mean an OpenAI web model this
    // workspace may not have; it now follows AI_MODELS_DEFAULT_FAST and is
    // answered from the SERP chain instead
    if (model === 'gpt4ominisearchpreview') {
      return resolveFastChatModel();
    }

    return OPENAI_MODEL_ALIASES[model] ?? model ?? OPENAI_FALLBACK_MODEL;
  }

  // One decisions call for several records: every record's questions are
  // prefixed with its id so the answers map back. A batch that fails answers
  // nobody, never a rejection.
  private async askDecisionsBatch(
    batch: FilterRecord[],
    spec: FilterSpec,
  ): Promise<Map<string, RecordVerdict>> {
    const answered = new Map<string, RecordVerdict>();
    const instructions = buildInstructions(spec);
    const required = getRequiredFields(spec.fields);

    if (batch.length === 1) {
      const [record] = batch;
      const questions: DecisionQuestions = {};

      for (const field of required) {
        const instruction = `${instructions}\n\nDecide "${field.name}"${field.description ? `: ${field.description}` : '.'}`;

        questions[field.name] =
          field.type === 'boolean'
            ? { type: 'boolean', instructions: instruction }
            : {
                type: 'choice',
                instructions: instruction,
                criteria: Object.fromEntries(
                  (field.enumValues ?? []).map((value) => [value, value]),
                ),
              };
      }

      try {
        const result = await this.decisionsService.evaluate({
          model: spec.model,
          state: {
            instructions,
            candidate: buildRecordText(record, spec.metadataFields),
          },
          questions,
        });

        answered.set(
          record.id,
          buildVerdict({
            id: record.id,
            raw: mapDecisionAnswersToRecord(result.answers, {
              booleanProbabilityThreshold: spec.probabilityThreshold,
              ...(spec.probabilityThresholds !== undefined && {
                booleanProbabilityThresholds: spec.probabilityThresholds,
              }),
            }),
            spec,
          }),
        );
      } catch (error) {
        answered.set(
          record.id,
          failedVerdict(
            record.id,
            error instanceof Error ? error.message : String(error),
          ),
        );
      }

      return answered;
    }

    const state: Record<string, unknown> = { instructions };
    const questions: DecisionQuestions = {};
    const idOf = new Map<string, string>();

    batch.forEach((record, index) => {
      const prefix = `r${index}`;

      idOf.set(prefix, record.id);
      state[prefix] = buildRecordText(record, spec.metadataFields);

      for (const field of required) {
        const instruction = `For \`${prefix}\`: ${instructions}\n\nDecide "${field.name}"${field.description ? `: ${field.description}` : '.'}`;

        questions[`${prefix}__${field.name}`] =
          field.type === 'boolean'
            ? { type: 'boolean', instructions: instruction }
            : {
                type: 'choice',
                instructions: instruction,
                criteria: Object.fromEntries(
                  (field.enumValues ?? []).map((value) => [value, value]),
                ),
              };
      }
    });

    try {
      const result = await this.decisionsService.evaluate({
        model: spec.model,
        state,
        questions,
      });

      for (const [prefix, id] of idOf) {
        const raw = mapDecisionAnswersToRecord(
          Object.fromEntries(
            required.flatMap((field) => {
              const answer = result.answers[`${prefix}__${field.name}`];

              return answer === undefined ? [] : [[field.name, answer]];
            }),
          ),
          {
            booleanProbabilityThreshold: spec.probabilityThreshold,
            ...(spec.probabilityThresholds !== undefined && {
              booleanProbabilityThresholds: spec.probabilityThresholds,
            }),
          },
        );

        answered.set(id, buildVerdict({ id, raw, spec }));
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);

      for (const record of batch) {
        answered.set(record.id, failedVerdict(record.id, message));
      }
    }

    return answered;
  }

  private buildResponseSchema(fields: FilterFieldSpec[], allowUnknown = false) {
    const properties: Record<string, Record<string, unknown>> = {
      id: { type: 'string' },
    };

    for (const field of fields) {
      properties[field.name] =
        field.type === 'boolean'
          ? { type: 'boolean' }
          : field.type === 'integer'
            ? { type: ['integer', 'null'] }
            : field.type === 'number'
              ? { type: ['number', 'null'] }
              : field.type === 'enum'
                ? {
                    type: 'string',
                    enum: enumOptionsOf(field, allowUnknown),
                  }
                : { type: 'string' };
    }

    return {
      type: 'object',
      properties: {
        results: {
          type: 'array',
          items: {
            type: 'object',
            properties,
            required: Object.keys(properties),
            additionalProperties: false,
          },
        },
      },
      required: ['results'],
      additionalProperties: false,
    };
  }

  private estimateCostUsd(stats: FilterRunStats): number {
    const [inputPrice, outputPrice] =
      PRICE_PER_MILLION_TOKENS[stats.model] ??
      PRICE_PER_MILLION_TOKENS[OPENAI_FALLBACK_MODEL];

    return Number(
      (
        (stats.inputTokens * inputPrice + stats.outputTokens * outputPrice) /
          1_000_000 +
        stats.webSearchCalls * WEB_SEARCH_CALL_USD +
        stats.groundedSearchCostUsd
      ).toFixed(6),
    );
  }

  // One model call. With web search it goes through the Responses API and its
  // web_search tool; otherwise through strict-schema chat completions. Token
  // and web-search usage are added to the run stats either way.
  private async completeOnce({
    system,
    user,
    spec,
    stats,
  }: {
    system: string;
    user: string;
    spec: FilterSpec;
    stats: FilterRunStats;
  }): Promise<string | null | undefined> {
    const schema = this.buildResponseSchema(
      spec.fields,
      spec.allowUnknown === true,
    );

    if (spec.webSearch === true) {
      const grounded = await this.completeFromProviderChain({
        system,
        user,
        spec,
        stats,
        schema,
      });

      if (grounded !== undefined) {
        return grounded;
      }

      // The Responses web_search tool needs an OpenAI model. When the run is on
      // the workspace's OpenRouter model, the SERP chain above is the answer
      // path; calling OpenAI here only produces a model-not-found failure.
      if (usesOpenRouter(stats.model)) {
        return null;
      }

      const response = await this.withProviderLimit('openai', () =>
        this.getOpenAiClient().responses.create({
          model: stats.model,
          instructions: system,
          input: user,
          // low context keeps each search at the cheapest price tier
          tools: [{ type: 'web_search_preview', search_context_size: 'low' }],
          text: {
            format: {
              type: 'json_schema',
              name: 'filter_results',
              strict: true,
              schema,
            },
          },
        }),
      );

      stats.inputTokens += response.usage?.input_tokens ?? 0;
      stats.billedCostUsd += billedCostOf(response.usage);
      stats.outputTokens += response.usage?.output_tokens ?? 0;
      stats.webSearchCalls += response.output.filter(
        (item) => item.type === 'web_search_call',
      ).length;
      this.countProviderAnswer(stats, 'openai');

      return response.output_text;
    }

    const cached =
      spec.cacheSystemPrompt === true && usesOpenRouter(stats.model)
        ? buildCachedSystemPrompt(repeatPromptForCache(system, stats.model))
        : undefined;
    const completion = await this.withOptionalTemperature((temperature) =>
      this.getChatClient(stats.model).chat.completions.create({
        model: stats.model,
        ...(temperature !== undefined && { temperature }),
        ...(cached !== undefined && { session_id: cached.sessionId }),
        ...(usesOpenRouter(stats.model) && {
          max_tokens: OPENROUTER_MAX_ANSWER_TOKENS,
        }),
        // OpenRouter's reasoning control; not in the OpenAI types
        ...(usesOpenRouter(stats.model) &&
          spec.reasoningEffort !== undefined &&
          ({ reasoning: { effort: spec.reasoningEffort } } as Record<
            string,
            unknown
          >)),
        messages: [
          cached?.message ?? { role: 'system', content: system },
          { role: 'user', content: user },
        ],
        response_format: {
          type: 'json_schema',
          json_schema: { name: 'filter_results', strict: true, schema },
        },
      }),
    );

    stats.inputTokens += completion.usage?.prompt_tokens ?? 0;
    stats.billedCostUsd += billedCostOf(completion.usage);
    stats.outputTokens += completion.usage?.completion_tokens ?? 0;
    stats.cachedInputTokens =
      (stats.cachedInputTokens ?? 0) +
      (completion.usage?.prompt_tokens_details?.cached_tokens ?? 0);

    return completion.choices[0]?.message?.content;
  }

  // Reasoning-style models reject a fixed temperature with a 400; the answer is
  // the same either way, so retry once without it instead of failing the column
  private async withOptionalTemperature<TResult>(
    request: (temperature: number | undefined) => Promise<TResult>,
  ): Promise<TResult> {
    try {
      return await request(0);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);

      if (!/temperature/i.test(message)) {
        throw error;
      }

      return request(undefined);
    }
  }

  private countProviderAnswer(
    stats: FilterRunStats,
    provider: WebSearchProviderId,
  ) {
    stats.webSearchProviders[provider] =
      (stats.webSearchProviders[provider] ?? 0) + 1;
  }

  // One limiter per provider, shared by every run in this process, so a big
  // column can keep SERP busy without flooding Sonar or the paid OpenAI tool.
  private withProviderLimit<TResult>(
    provider: WebSearchProviderId,
    task: () => Promise<TResult>,
  ): Promise<TResult> {
    let limiter = this.providerLimiters.get(provider);

    if (!limiter) {
      limiter = new Sema(resolveProviderConcurrency(provider));
      this.providerLimiters.set(provider, limiter);
    }

    const guard = limiter;

    return (async () => {
      await guard.acquire();

      try {
        return await task();
      } finally {
        guard.release();
      }
    })();
  }

  // Walks the provider chain (ARX_WEB_SEARCH_PROVIDERS, default perplexity,
  // serp, openai). A step that gives nothing usable (not configured, failed,
  // or evidence without an answer) hands the record to the next one. Returns
  // undefined to let the caller run the paid OpenAI web search, and an empty
  // result, an unanswered record, when the chain ends without "openai".
  private async completeFromProviderChain(input: {
    system: string;
    user: string;
    spec: FilterSpec;
    stats: FilterRunStats;
    schema: Record<string, unknown>;
  }): Promise<string | undefined> {
    for (const provider of resolveWebSearchProviderChain()) {
      if (provider === 'openai') {
        return undefined;
      }

      const answer =
        provider === 'perplexity'
          ? await this.completeFromSonar(input)
          : await this.completeFromSearchEvidence(input);

      if (answer !== undefined) {
        this.countProviderAnswer(input.stats, provider);

        return answer;
      }
    }

    return JSON.stringify({ results: [] });
  }

  // Perplexity Sonar: live web search and the structured answer in one call.
  private async completeFromSonar({
    system,
    user,
    stats,
    schema,
  }: {
    system: string;
    user: string;
    stats: FilterRunStats;
    schema: Record<string, unknown>;
  }): Promise<string | undefined> {
    const webSearch = this.arxWebSearchService;

    if (!webSearch?.isStructuredAvailable()) {
      return undefined;
    }

    // Sonar is paced to the key's rate limit; past this much queue the lookup
    // goes to the next provider instead of waiting (off unless configured).
    const spillMs = resolveSonarSpillMs();

    if (spillMs > 0 && (webSearch.sonarBacklogMs ?? 0) > spillMs) {
      return undefined;
    }

    const sonar = await this.withProviderLimit('perplexity', () =>
      webSearch.completeStructured({
        system: `${system}\n\nAnswer from live web search about the exact record: match its name and, when given, its domain. If only a similarly named, usually bigger, company matches, that is not the record: answer as if nothing was found. Prefer the most recent figure. When no credible answer exists, leave the field empty (null for numbers, "unknown" for text and lists). Never guess.`,
        user,
        schema,
      }),
    );

    if (sonar === null) {
      return undefined;
    }

    stats.groundedSearches += 1;
    stats.groundedSearchCostUsd += sonar.costUsd;
    stats.inputTokens += sonar.inputTokens;
    stats.outputTokens += sonar.outputTokens;

    // Valid schema JSON, empty values included: "no credible answer" is an
    // answer, not a failure, and trying another search would cost more.
    return sonar.content;
  }

  // Cheap web lookup: write one search query, fetch a Google SERP and extract
  // the answer from it with a strict-schema chat call. Returns undefined when
  // the search gave nothing usable or the evidence held no answer.
  private async completeFromSearchEvidence({
    system,
    user,
    spec,
    stats,
    schema,
  }: {
    system: string;
    user: string;
    spec: FilterSpec;
    stats: FilterRunStats;
    schema: Record<string, unknown>;
  }): Promise<string | undefined> {
    const webSearch = this.arxWebSearchService;

    if (!webSearch?.isSerpAvailable()) {
      return undefined;
    }

    try {
      const query = await this.writeSearchQuery({ user, spec, stats });
      const evidence = await this.withProviderLimit('serp', () =>
        webSearch.search(query, { serpOnly: true }),
      );

      if (evidence === null) {
        return undefined;
      }

      stats.groundedSearches += 1;
      stats.groundedSearchCostUsd += evidence.costUsd;

      const completion = await this.withOptionalTemperature((temperature) =>
        this.getChatClient(stats.model).chat.completions.create({
          model: stats.model,
          ...(temperature !== undefined && { temperature }),
          messages: [
            {
              role: 'system',
              content: `${system}\n\nAnswer only from the WEB EVIDENCE below, which is web search output for the query "${evidence.query}". Prefer the most recent figure. When the evidence holds no credible answer, leave the field empty (null for numbers, "unknown" for text and lists). Never guess.`,
            },
            {
              role: 'user',
              content: `${user}\n\nWEB EVIDENCE\n${evidence.text}`,
            },
          ],
          response_format: {
            type: 'json_schema',
            json_schema: { name: 'filter_results', strict: true, schema },
          },
        }),
      );

      stats.inputTokens += completion.usage?.prompt_tokens ?? 0;
      stats.billedCostUsd += billedCostOf(completion.usage);
      stats.outputTokens += completion.usage?.completion_tokens ?? 0;

      const content = completion.choices[0]?.message?.content;

      return content && hasSubstantiveAnswer(content) ? content : undefined;
    } catch (error) {
      this.logger.warn(
        `Search-grounded lookup failed, trying the next provider: ${error instanceof Error ? error.message : String(error)}`,
      );

      return undefined;
    }
  }

  private async writeSearchQuery({
    user,
    spec,
    stats,
  }: {
    user: string;
    spec: FilterSpec;
    stats: FilterRunStats;
  }): Promise<string> {
    const completion = await this.withOptionalTemperature((temperature) =>
      this.getChatClient(stats.model).chat.completions.create({
        model: stats.model,
        ...(temperature !== undefined && { temperature }),
        // A reasoning-style fast model spends tens of tokens thinking before
        // it writes the query; a 40-token cap returns null with finish "length"
        max_tokens: 400,
        messages: [
          {
            role: 'system',
            content:
              'Write one Google search query of at most 12 words that would surface the answer to the task for the record. Name the company or person explicitly. Reply with the query only.',
          },
          {
            role: 'user',
            content: `Task:\n${spec.criteria.trim()}\n\n${user}`,
          },
        ],
      }),
    );

    stats.inputTokens += completion.usage?.prompt_tokens ?? 0;
    stats.billedCostUsd += billedCostOf(completion.usage);
    stats.outputTokens += completion.usage?.completion_tokens ?? 0;

    return (completion.choices[0]?.message?.content ?? '')
      .replace(/^["'\s]+|["'\s]+$/g, '')
      .slice(0, 200);
  }

  // Strict structured output: the API itself guarantees booleans and enum
  // values, so the model cannot invent a label outside the contract.
  private async askOpenAiBatch(
    batch: FilterRecord[],
    spec: FilterSpec,
    stats: FilterRunStats,
  ): Promise<Map<string, RecordVerdict>> {
    const answered = new Map<string, RecordVerdict>();
    const system = buildFilterSystemPrompt(spec);
    const user = batch
      .map(
        (record) =>
          `RECORD ${record.id}\n${buildRecordText(record, spec.metadataFields)}`,
      )
      .join('\n\n---\n\n');

    for (let attempt = 1; attempt <= OPENAI_ATTEMPTS; attempt++) {
      try {
        const content = await this.completeOnce({ system, user, spec, stats });
        const parsed = content
          ? (JSON.parse(content) as {
              results?: Array<Record<string, unknown>>;
            })
          : null;

        for (const result of parsed?.results ?? []) {
          const id = typeof result.id === 'string' ? result.id : '';

          if (batch.some((record) => record.id === id)) {
            answered.set(id, buildVerdict({ id, raw: result, spec }));
          }
        }

        return answered;
      } catch (error) {
        if (attempt === OPENAI_ATTEMPTS || !isRetryable(error)) {
          const message = isQuotaExhaustedError(error)
            ? "The AI account's credits are exhausted (credit_balance_exhausted). Top it up and run again."
            : error instanceof Error
              ? error.message
              : String(error);

          this.logger.warn(`AI filter OpenAI call failed: ${message}`);

          for (const record of batch) {
            answered.set(record.id, failedVerdict(record.id, message));
          }

          return answered;
        }

        const baseMs = isRateLimit(error) ? 4000 : 1000;

        await sleep(2 ** (attempt - 1) * baseMs + Math.random() * 500);
      }
    }

    return answered;
  }
}
