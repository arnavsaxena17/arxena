import { Injectable, Logger } from '@nestjs/common';

import { isDefined } from 'twenty-shared/utils';

import { TwentyConfigService } from 'src/engine/core-modules/twenty-config/twenty-config.service';
import {
  DECISIONS_ENDPOINT_URL,
  DECISION_MODEL_ID,
  DECISION_MODELS,
  DEFAULT_DECISION_WIRE_MODEL,
  type DecisionModelDefinition,
} from 'src/engine/metadata-modules/ai/ai-decisions/constants/decisions.const';
import {
  type DecisionEvaluateRequest,
  type DecisionEvaluateResponse,
} from 'src/engine/metadata-modules/ai/ai-decisions/types/decision.type';
import {
  fromDecisionWireAnswers,
  toDecisionWireQuestions,
  type DecisionWireAnswer,
} from 'src/engine/metadata-modules/ai/ai-decisions/utils/map-decision-wire.util';
import {
  AiException,
  AiExceptionCode,
} from 'src/engine/metadata-modules/ai/ai.exception';

// One client for every decision model. The Decisions API takes the same
// request for all of them, so the model is only a slug: switching from Jev to
// Clef or Mercury is a config change, not a code change.
@Injectable()
export class DecisionsService {
  private readonly logger = new Logger(DecisionsService.name);

  constructor(private readonly twentyConfigService: TwentyConfigService) {}

  isConfigured(): boolean {
    return isDefined(this.getApiKey());
  }

  // The pseudo id callers store. It resolves to DECISIONS_MODEL at call time.
  getDefaultModelId(): string {
    return DECISION_MODEL_ID;
  }

  listModels(): DecisionModelDefinition[] {
    return DECISION_MODELS;
  }

  // `decisions` (or a legacy jev alias) means "the configured default".
  // Anything else is treated as a wire slug and passed through.
  resolveWireModel(requestedModel?: string): string {
    if (!isDefined(requestedModel) || requestedModel.trim() === '') {
      return this.getConfiguredWireModel();
    }

    const normalized = requestedModel.trim();

    if (normalized === DECISION_MODEL_ID) {
      return this.getConfiguredWireModel();
    }

    return normalized;
  }

  async evaluate(
    request: DecisionEvaluateRequest,
  ): Promise<DecisionEvaluateResponse> {
    const apiKey = this.getApiKey();

    if (!isDefined(apiKey)) {
      throw new AiException(
        'OPENROUTER_API_KEY is required to use the decisions API.',
        AiExceptionCode.AGENT_EXECUTION_FAILED,
      );
    }

    const wireModel = this.resolveWireModel(request.model);

    const response = await fetch(DECISIONS_ENDPOINT_URL, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${apiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        model: wireModel,
        state: request.state,
        questions: toDecisionWireQuestions(request.questions),
      }),
      // A stalled connection must not hang the caller: judges and column runs
      // all go through here
      signal: AbortSignal.timeout(60_000),
    });

    if (!response.ok) {
      const errorText = await response.text();

      this.logger.error(
        `Decisions evaluate failed (${response.status}): ${errorText}`,
      );

      throw new AiException(
        `Decisions evaluation failed with status ${response.status}`,
        AiExceptionCode.AGENT_EXECUTION_FAILED,
      );
    }

    const body = (await response.json()) as {
      model?: string;
      answers?: Record<string, DecisionWireAnswer>;
      usage?: {
        input_tokens?: number;
        output_tokens?: number;
        cost?: number;
      };
    };

    if (!isDefined(body.answers)) {
      throw new AiException(
        'Decisions evaluation returned no answers',
        AiExceptionCode.AGENT_EXECUTION_FAILED,
      );
    }

    return {
      model: body.model ?? wireModel,
      answers: fromDecisionWireAnswers(body.answers),
      usage: isDefined(body.usage)
        ? {
            inputTokens: body.usage.input_tokens,
            outputTokens: body.usage.output_tokens,
            costUsd: body.usage.cost,
          }
        : undefined,
    };
  }

  private getConfiguredWireModel(): string {
    const configured = this.twentyConfigService.get('DECISIONS_MODEL');

    return isDefined(configured) && configured.trim() !== ''
      ? configured.trim()
      : DEFAULT_DECISION_WIRE_MODEL;
  }

  private getApiKey(): string | undefined {
    const configuredApiKey = this.twentyConfigService.get('OPENROUTER_API_KEY');

    if (isDefined(configuredApiKey) && configuredApiKey.trim() !== '') {
      return configuredApiKey.trim();
    }

    return undefined;
  }
}
