import { Injectable, Logger, Optional } from '@nestjs/common';

import { stepCountIs, type ModelMessage, type ToolSet } from 'ai';
import { isDefined } from 'twenty-shared/utils';

import { SOURCING_SEARCH_TOOLS } from 'src/engine/core-modules/sourcing/constants/sourcing-search-tools.const';
import { SourcingSearchToolsService } from 'src/engine/core-modules/sourcing/search-tools/sourcing-search-tools.service';
import {
  SourcingRunStore,
  type AgentRunState,
} from 'src/engine/core-modules/sourcing/sourcing-run.store';
import {
  approxTokens,
  renderTraceEvent,
  type TraceEvent,
} from 'src/engine/core-modules/sourcing/trace';
import { type ToolInput } from 'src/engine/core-modules/tool/types/tool-input.type';
import {
  AiSdkExecutionService,
  runGenerateText,
} from 'src/engine/metadata-modules/ai/ai-billing/services/ai-sdk-execution.service';
import { AI_TELEMETRY_CONFIG } from 'src/engine/metadata-modules/ai/ai-models/constants/ai-telemetry.const';
import { AiModelRegistryService } from 'src/engine/metadata-modules/ai/ai-models/services/ai-model-registry.service';

const TOOL_CALL_BUDGET = Number(process.env.SOURCING_TOOL_CALL_BUDGET ?? 16);

const DEFAULT_SOURCING_MODEL_ID =
  process.env.SOURCING_MODEL_ID ??
  'openrouter/deepseek/deepseek-v4.1-flash-1214';

const systemPrompt = (targetResults: number) =>
  `You are a sourcing engineer at Arxena. A recruiter needs ${targetResults} qualified results for
a requirement. Collect them with the search tools you have.

Rules:
- Say in one short sentence what you are about to do and why.
- Probe with want about 25, read the result, then decide from its counts and fail reasons:
  page on with resumeQueryId, refine, broaden or switch.
- Never repeat a query and page you already ran.
- Stop when a result's progress shows remainingToTarget 0.`;

type QueryProgress = { qualified?: number; remainingToTarget?: number | null };

// Runs the agent loop against one source's real search tools on one
// project, with a trace of every step: the harness for comparing query
// strategies (agent-written queries, generators, skill wording) on real briefs.
// It spends real money on paid sources.
@Injectable()
export class SourcingEvalService {
  private readonly logger = new Logger(SourcingEvalService.name);

  constructor(
    private readonly store: SourcingRunStore,
    private readonly sourcingSearchToolsService: SourcingSearchToolsService,
    @Optional()
    private readonly aiModelRegistryService?: AiModelRegistryService,
    @Optional()
    private readonly aiSdkExecutionService?: AiSdkExecutionService,
  ) {}

  async startRun({
    runId,
    peopleQuery,
    targetSource,
    targetResults,
    workspaceId,
    projectId,
  }: {
    runId: string;
    peopleQuery: string;
    targetSource: string;
    targetResults: number;
    workspaceId: string;
    // The project whose tab and ledger the run writes to
    projectId: string;
  }) {
    const prompt = `Requirement: ${peopleQuery}
    Results needed: ${targetResults}

    Collect ${targetResults} qualified results for that requirement.`;

    const state: AgentRunState = {
      runId,
      prompt,
      messages: [{ role: 'user', content: prompt }],
      toolCallCount: 0,
      status: 'running',
    };

    await this.store.save(state);

    let progress: QueryProgress = {};
    const configuredTools = this.sourcingSearchToolsService.listConfigured();
    const tools: ToolSet = {};

    for (const { name, sourceKey } of SOURCING_SEARCH_TOOLS) {
      const searchTool = configuredTools.get(name);

      if (sourceKey !== targetSource || searchTool === undefined) {
        continue;
      }

      tools[name] = {
        description: searchTool.description,
        inputSchema: searchTool.inputSchema as ToolSet[string]['inputSchema'],
        execute: async (input: ToolInput) => {
          const output = await searchTool.execute(input, {
            workspaceId,
            projectId,
          });
          const result = output.result as
            | { progress?: QueryProgress }
            | undefined;

          progress = result?.progress ?? progress;

          return output;
        },
      };
    }

    if (Object.keys(tools).length === 0) {
      throw new Error(`No configured search tool for source ${targetSource}`);
    }

    let toolCallCount = 0;
    const budget = TOOL_CALL_BUDGET;

    const emit = async (event: TraceEvent) => {
      this.logger.log(`[sourcing] ${event.type} run=${event.runId}`);
      this.logger.log(renderTraceEvent(event));
      await this.store.appendTrace(event);
    };

    const registeredModel = this.resolveModel();

    const result = await runGenerateText(this.aiSdkExecutionService, {
      workspaceId,
      modelId: registeredModel.modelId,
      options: {
        model: registeredModel.model,
        system: systemPrompt(targetResults),
        messages: state.messages,
        tools,
        experimental_telemetry: AI_TELEMETRY_CONFIG,
        stopWhen: (step) =>
          stepCountIs(budget + 2)(step) ||
          progress.remainingToTarget === 0 ||
          toolCallCount >= budget,

        prepareStep: async ({ stepNumber, messages }) => {
          await emit({
            type: 'context-before-call',
            runId,
            stepNumber,
            toolCallsSoFar: toolCallCount,
            messages: messages as ModelMessage[],
            approxTokens: approxTokens(messages as ModelMessage[]),
            at: new Date().toISOString(),
          });

          return {};
        },

        onStepFinish: async (step) => {
          toolCallCount += step.toolCalls.length;

          await emit({
            type: 'model-step',
            runId,
            stepNumber: toolCallCount - 1,
            reasoning: step.reasoningText?.trim() || null,
            text: step.text?.trim() || null,
            toolCalls: step.toolCalls.map((call) => ({
              toolCallId: call.toolCallId,
              toolName: call.toolName,
              input: call.input,
            })),
            toolResults: step.toolResults.map((toolResult) => ({
              toolCallId: toolResult.toolCallId,
              toolName: toolResult.toolName,
              output: toolResult.output,
            })),
            finishReason: step.finishReason,
            usage: step.usage,
            at: new Date().toISOString(),
          });
        },
      },
    });

    const nextState: AgentRunState = {
      ...state,
      messages: [...state.messages, ...result.response.messages],
      toolCallCount,
      status: 'finished',
    };

    await this.store.save(nextState);

    await emit({
      type: 'run-finished',
      runId,
      totalToolCalls: toolCallCount,
      finalText: result.text,
      at: new Date().toISOString(),
    });

    const qualified = progress.qualified ?? 0;

    if (qualified < targetResults) {
      this.logger.warn(
        `Run ${runId} ended at ${qualified}/${targetResults} qualified after ${toolCallCount} tool calls`,
      );
    }

    return { state: nextState, targetResults, collected: qualified };
  }

  private resolveModel() {
    if (!isDefined(this.aiModelRegistryService)) {
      throw new Error(
        'AiModelRegistryService is not available; cannot resolve a sourcing model.',
      );
    }

    const model =
      this.aiModelRegistryService.getModel(DEFAULT_SOURCING_MODEL_ID) ??
      this.aiModelRegistryService.getDefaultSpeedModel();

    return model;
  }
}
