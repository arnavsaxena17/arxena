import { Injectable, Logger, Optional } from '@nestjs/common';

import { isNonEmptyString } from '@sniptt/guards';
import { type LanguageModel } from 'ai';
import { isDefined } from 'twenty-shared/utils';

import { TitleExpansionService } from 'src/engine/core-modules/title-taxonomy/title-expansion.service';
import { BRIGHT_DATA_LUDICROUS_MAX_SHARDS } from 'src/engine/core-modules/bright-data/ludicrous/constants/bright-data-ludicrous-pricing.const';
import {
  specialtyPhrasesFor,
  splitTaxonomyTitles,
} from 'src/engine/core-modules/bright-data/ludicrous/utils/split-taxonomy-titles.util';
import {
  brightDataLudicrousPlanLlmSchema,
  type BrightDataLudicrousPlanLlmOutput,
} from 'src/engine/core-modules/bright-data/ludicrous/schemas/bright-data-ludicrous-plan-llm.schema';
import { type BrightDataLudicrousEntity } from 'src/engine/core-modules/bright-data/ludicrous/types/bright-data-ludicrous.types';
import {
  buildBrightDataLudicrousPlannerPrompt,
  buildBrightDataLudicrousPlannerSystemPrompt,
} from 'src/engine/core-modules/bright-data/ludicrous/prompts/bright-data-ludicrous-planner.prompt';
import { AI_TELEMETRY_CONFIG } from 'src/engine/metadata-modules/ai/ai-models/constants/ai-telemetry.const';
import {
  AiSdkExecutionService,
  runGenerateObject,
} from 'src/engine/metadata-modules/ai/ai-billing/services/ai-sdk-execution.service';
import { AiModelRegistryService } from 'src/engine/metadata-modules/ai/ai-models/services/ai-model-registry.service';

const PLANNER_MAX_OUTPUT_TOKENS = 6_000;
const PLANNER_ATTEMPT_TIMEOUT_MS = 45_000;
const PLANNER_MAX_MODEL_ATTEMPTS = 3;
const TAXONOMY_MAX_TITLES_PER_SHARD = 12;
// A plan without title patterns keeps every taxonomy title, as before
const EMPTY_TITLE_RUBRIC = {
  titleIncludePatterns: [] as string[],
  titleExcludePatterns: [] as string[],
};

export type BrightDataLudicrousEstimateInput = {
  workspaceId: string;
  // For the provider call log only; planning writes nothing to a project
  projectId?: string;
  entity: BrightDataLudicrousEntity;
  rawQuery: string;
  targetCount?: number;
  modelId?: string;
  userWorkspaceId?: string | null;
  // A boolean title filter from the job-title taxonomy. When set, it replaces
  // the planner's title list for people searches, so a role that is a function
  // x grade (Head of Manufacturing -> VP Manufacturing) is matched as a class.
  titleExpression?: string;
  // LinkedIn industry labels resolved by the sources skill. When set, the
  // planner may not substitute a broader or made-up label.
  industryLabels?: string[];
  // Code-owned company context. The planner reads the company, place and
  // industry out of a sentence, so "of Jubilant FoodWorks Ltd." reaches the
  // engine as whatever the model decided. When the caller has already resolved
  // the company, these overwrite the same filters the title expression owns,
  // so one canonical spelling is searched instead of a guess.
  companyNames?: string[];
  countryCodes?: string[];
  cities?: string[];
};

const escapeRegExp = (value: string): string =>
  value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

@Injectable()
export class BrightDataLudicrousPlannerService {
  private readonly logger = new Logger(BrightDataLudicrousPlannerService.name);

  constructor(
    @Optional()
    private readonly aiModelRegistryService?: AiModelRegistryService,
    @Optional()
    private readonly aiSdkExecutionService?: AiSdkExecutionService,
    @Optional()
    private readonly titleExpansionService?: TitleExpansionService,
  ) {}

  // The natural-language request as shard filters, nothing fetched or
  // stored: the planner's model reads the sentence and code owns the title,
  // industry and company filters it was given. run_sourcing_query and the
  // Bright Data tool run these filters through the shared sourcing pipeline.
  async planShardFilters(
    input: BrightDataLudicrousEstimateInput,
  ): Promise<BrightDataLudicrousPlanLlmOutput> {
    const generated = await this.generateShards(input);

    // A role set resolved by the taxonomy is a boolean title filter, not a
    // list of words: it keeps "VP Manufacturing" when the user said "Head of
    // Manufacturing". The planner still writes relevanceCriteria, but code
    // owns the title filter.
    if (input.entity === 'people' && isNonEmptyString(input.titleExpression)) {
      this.applyTitleExpression(generated, input.titleExpression);
    } else {
      await this.addTaxonomyTitles(input.entity, generated);
    }

    // The industry label is the one thing the planner most often broadens or
    // invents. When the caller has resolved it, it is code-owned too: for a
    // company search it compiles to `industry`, for a people search to
    // `current_company_industry`. Whether to send it at all is the caller's
    // policy, not the planner's, because a company-anchored people search is
    // already pinned and an industry filter there only removes rows.
    if ((input.industryLabels?.length ?? 0) > 0) {
      this.applyIndustryLabels(generated, input.industryLabels ?? []);
    }

    // By the time a people search runs the company has been resolved, so its
    // name and market are facts rather than something to read out of a
    // sentence. Code owns them the same way it owns the title filter.
    if (
      input.entity === 'people' &&
      ((input.companyNames?.length ?? 0) > 0 ||
        (input.countryCodes?.length ?? 0) > 0 ||
        (input.cities?.length ?? 0) > 0)
    ) {
      this.applyCompanyContext(generated, {
        companyNames: input.companyNames ?? [],
        countryCodes: input.countryCodes ?? [],
        cities: input.cities ?? [],
      });
    }

    // Most relevant slices first, capped like the old plans were
    return {
      ...generated,
      shards: [...generated.shards]
        .sort((left, right) => left.priority - right.priority)
        .slice(0, BRIGHT_DATA_LUDICROUS_MAX_SHARDS),
    };
  }

  // The model names the titles it can think of; the job-title taxonomy adds the
  // curated titles for the same function and grade (for a CEO: chief executive,
  // managing director, founder, president). A user-written boolean title string
  // is never touched. Planning must not fail because the taxonomy is down.
  private applyTitleExpression(
    generated: BrightDataLudicrousPlanLlmOutput,
    expression: string,
  ): void {
    for (const shard of generated.shards) {
      shard.filter.booleanTitleExpression = expression;
      shard.filter.titles = [];
    }

    this.logger.log(
      `Bright Data planner: taxonomy title expression replaces the planner's titles (${expression.length} chars)`,
    );
  }

  // Overwrites the company, country and city filters with the values the
  // caller resolved. The planner still writes the sentence-level intent, but a
  // wrong or missing company spelling is the single largest source of empty
  // people searches, so the anchors are not left to the model.
  private applyCompanyContext(
    generated: BrightDataLudicrousPlanLlmOutput,
    {
      companyNames,
      countryCodes,
      cities,
    }: {
      companyNames: string[];
      countryCodes: string[];
      cities: string[];
    },
  ): void {
    const companies = [
      ...new Set(companyNames.map((name) => name.trim())),
    ].filter((name) => name.length > 0);
    const countries = [
      ...new Set(countryCodes.map((code) => code.trim().toUpperCase())),
    ].filter((code) => code.length > 0);
    const cityNames = [...new Set(cities.map((city) => city.trim()))].filter(
      (city) => city.length > 0,
    );

    for (const shard of generated.shards) {
      if (companies.length > 0) {
        shard.filter.companyNames = companies;
      }

      if (countries.length > 0) {
        shard.filter.countryCodes = countries;
      }

      if (cityNames.length > 0) {
        shard.filter.cities = cityNames;
      }
    }

    this.logger.log(
      `Bright Data planner: company context forced (companies=${companies.join(', ') || 'none'}, countries=${countries.join(', ') || 'none'}, cities=${cityNames.join(', ') || 'none'})`,
    );
  }

  private applyIndustryLabels(
    generated: BrightDataLudicrousPlanLlmOutput,
    labels: string[],
  ): void {
    const unique = [...new Set(labels.map((label) => label.trim()))].filter(
      (label) => label.length > 0,
    );

    for (const shard of generated.shards) {
      shard.filter.industries = unique;
    }

    // The relevance judge must accept the same industry the query asks for;
    // otherwise a correct row can be sampled as "wrong industry" and the
    // estimate reads 0% precision.
    generated.rubric.industryIncludePatterns = unique.map(escapeRegExp);

    this.logger.log(
      `Bright Data planner: industry label${unique.length === 1 ? '' : 's'} forced to ${unique.join(', ')}`,
    );
  }

  private async addTaxonomyTitles(
    entity: BrightDataLudicrousEntity,
    generated: BrightDataLudicrousPlanLlmOutput,
  ): Promise<void> {
    if (entity !== 'people' || !isDefined(this.titleExpansionService)) {
      return;
    }

    // Generic titles the taxonomy offered, with the slice they came from, so
    // one extra slice can ask the profile text for the specialty instead
    const genericTitles = new Set<string>();
    let genericSource: (typeof generated.shards)[number] | undefined;

    for (const shard of generated.shards) {
      const { titles, booleanTitleExpression } = shard.filter;

      if (titles.length === 0 || booleanTitleExpression.trim() !== '') {
        continue;
      }

      try {
        const expansion = await this.titleExpansionService.expandTitles(
          titles,
          { maxTitles: TAXONOMY_MAX_TITLES_PER_SHARD },
        );
        const split = splitTaxonomyTitles({
          added: expansion.added,
          rubric: generated.rubric ?? EMPTY_TITLE_RUBRIC,
          excludeTitleWords: shard.filter.excludeTitleWords ?? [],
        });

        if (split.specific.length > 0) {
          shard.filter.titles = [...new Set([...titles, ...split.specific])];
          this.logger.log(
            `Shard ${shard.key}: job-title taxonomy added ${split.specific.join(', ')}`,
          );
        }

        if (split.generic.length > 0 || split.excluded.length > 0) {
          this.logger.log(
            `Shard ${shard.key}: kept out of the title filter: generic ${split.generic.join(', ') || 'none'}; excluded ${split.excluded.join(', ') || 'none'}`,
          );
        }

        split.generic.forEach((title) => genericTitles.add(title));
        genericSource ??= split.generic.length > 0 ? shard : undefined;
      } catch (error) {
        this.logger.warn(
          `Job-title taxonomy expansion skipped for shard ${shard.key}: ${error instanceof Error ? error.message : String(error)}`,
        );
      }
    }

    this.addGenericTitleShard(generated, genericSource, [...genericTitles]);
  }

  // A "Consultant Physician" whose profile says nephrology is a nephrologist.
  // Generic titles are searched only together with the specialty words in the
  // profile text, in a last slice that is fetched after the title matches and
  // cut first when the budget runs out.
  private addGenericTitleShard(
    generated: BrightDataLudicrousPlanLlmOutput,
    source: BrightDataLudicrousPlanLlmOutput['shards'][number] | undefined,
    genericTitles: string[],
  ): void {
    if (
      !isDefined(source) ||
      genericTitles.length === 0 ||
      generated.shards.length >= BRIGHT_DATA_LUDICROUS_MAX_SHARDS
    ) {
      return;
    }

    const specialtyPhrases = specialtyPhrasesFor({
      typedTitles: source.filter.titles,
      rubric: generated.rubric ?? EMPTY_TITLE_RUBRIC,
    });

    if (specialtyPhrases.length === 0) {
      return;
    }

    const key = `${source.key}_generic_titles`;

    generated.shards.push({
      key,
      rationale: `Generic titles (${genericTitles.join(', ')}) whose profile names the specialty (${specialtyPhrases.join(', ')})`,
      priority:
        Math.max(...generated.shards.map((shard) => shard.priority)) + 1,
      filter: {
        ...source.filter,
        titles: genericTitles,
        booleanTitleExpression: '',
        skills: [],
        specialtiesAny: specialtyPhrases,
      },
    });

    this.logger.log(
      `Shard ${key}: generic titles ${genericTitles.join(', ')} only where the profile says ${specialtyPhrases.join(' or ')}`,
    );
  }

  private async resolveModel(input: {
    workspaceId: string;
    modelId?: string;
  }): Promise<{ modelId: string; model: LanguageModel }> {
    if (!isDefined(this.aiModelRegistryService)) {
      throw new Error('No AI model registry is available for query planning');
    }

    const modelId =
      input.modelId ??
      this.aiModelRegistryService.getDefaultSpeedModel().modelId;

    return this.aiModelRegistryService.resolveModelForAgentInWorkspace(
      { modelId },
      input.workspaceId,
    );
  }

  // Primary model first (explicit, else the workspace fast model), then the
  // workspace smart model, then other recommended models. Distinct ids only.
  private getPlannerModelIds(input: { modelId?: string }): string[] {
    if (!isDefined(this.aiModelRegistryService)) {
      return [];
    }

    const registry = this.aiModelRegistryService;
    const candidates = [
      input.modelId,
      registry.getDefaultSpeedModel().modelId,
      registry.getDefaultPerformanceModel().modelId,
      ...registry.getRecommendedModelIds(),
    ].filter((modelId): modelId is string => isNonEmptyString(modelId));

    return [...new Set(candidates)]
      .filter((modelId) => isDefined(registry.getModel(modelId)))
      .slice(0, PLANNER_MAX_MODEL_ATTEMPTS);
  }

  // A slow or empty answer from one model must not fail the whole estimate, so
  // each attempt is time-boxed and the next model is tried on any failure.
  private async generateShards(
    input: BrightDataLudicrousEstimateInput,
  ): Promise<BrightDataLudicrousPlanLlmOutput> {
    const modelIds = this.getPlannerModelIds(input);

    if (modelIds.length === 0) {
      throw new Error('No AI model is available for query planning');
    }

    let lastError: unknown;

    for (const modelId of modelIds) {
      try {
        return await this.generateShardsWithModel(input, modelId);
      } catch (error) {
        lastError = error;
        this.logger.warn(
          `Planner model ${modelId} failed (${error instanceof Error ? error.message : String(error)}); ${modelId === modelIds[modelIds.length - 1] ? 'no models left' : 'trying the next model'}`,
        );
      }
    }

    throw lastError instanceof Error
      ? lastError
      : new Error('Query planning failed on every model');
  }

  private async generateShardsWithModel(
    input: BrightDataLudicrousEstimateInput,
    modelId: string,
  ): Promise<BrightDataLudicrousPlanLlmOutput> {
    const { model } = await this.resolveModel({ ...input, modelId });
    const result = await runGenerateObject(this.aiSdkExecutionService, {
      workspaceId: input.workspaceId,
      modelId,
      options: {
        model,
        schema: brightDataLudicrousPlanLlmSchema,
        system: buildBrightDataLudicrousPlannerSystemPrompt(input.entity),
        prompt: buildBrightDataLudicrousPlannerPrompt({
          entity: input.entity,
          rawQuery: input.rawQuery,
          targetCount: input.targetCount,
        }),
        maxOutputTokens: PLANNER_MAX_OUTPUT_TOKENS,
        abortSignal: AbortSignal.timeout(PLANNER_ATTEMPT_TIMEOUT_MS),
        // Planning is structured extraction. With reasoning on, deepseek flash
        // spent ~12k thinking tokens (~2 minutes) and blew the 90s REST timeout;
        // off it answers in a few seconds. Keyed by provider name, so other
        // providers ignore it.
        providerOptions: { openrouter: { reasoning: { enabled: false } } },
        experimental_telemetry: AI_TELEMETRY_CONFIG,
      },
    });

    return brightDataLudicrousPlanLlmSchema.parse(result.object);
  }
}
