import { Injectable, Logger } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';

import {
  generateText,
  jsonSchema,
  type LanguageModelUsage,
  NoObjectGeneratedError,
  Output,
  stepCountIs,
  type StepResult,
  type ToolSet,
} from 'ai';
import { AUTO_SELECT_SMART_MODEL_ID } from 'twenty-shared/constants';
import { type ActorMetadata } from 'twenty-shared/types';
import { isDefined } from 'twenty-shared/utils';
import { type Repository } from 'typeorm';

import { isUserAuthContext } from 'src/engine/core-modules/auth/guards/is-user-auth-context.guard';
import { type WorkspaceAuthContext } from 'src/engine/core-modules/auth/types/workspace-auth-context.type';
import { TOOL_EXECUTION_DURATION_MS_BUCKET_BOUNDARIES } from 'src/engine/core-modules/metrics/constants/tool-execution-duration-ms-bucket-boundaries.constant';
import { TOOL_OUTPUT_TOKENS_BUCKET_BOUNDARIES } from 'src/engine/core-modules/metrics/constants/tool-output-tokens-bucket-boundaries.constant';
import { MetricsService } from 'src/engine/core-modules/metrics/metrics.service';
import { MetricsKeys } from 'src/engine/core-modules/metrics/types/metrics-keys.type';
import { type ToolProviderContext } from 'src/engine/core-modules/tool-provider/interfaces/tool-provider-context.type';
import { ToolRegistryService } from 'src/engine/core-modules/tool-provider/services/tool-registry.service';
import { estimateToolOutputTokens } from 'src/engine/core-modules/tool-provider/utils/estimate-tool-output-tokens.util';
import { getToolMetricName } from 'src/engine/core-modules/tool-provider/utils/get-tool-metric-name.util';
import { isToolOutputSuccessful } from 'src/engine/core-modules/tool-provider/utils/is-tool-output-successful.util';
import { UsageOperationType } from 'src/engine/core-modules/usage/enums/usage-operation-type.enum';
import { WorkspaceEntity } from 'src/engine/core-modules/workspace/workspace.entity';
import { WORKFLOW_AGENT_EXCLUDED_TOOL_NAMES } from 'src/engine/metadata-modules/ai/ai-agent-execution/constants/workflow-agent-excluded-tool-names.constant';
import { WORKFLOW_AGENT_REGISTRY_TOOL_CATEGORIES } from 'src/engine/metadata-modules/ai/ai-agent-execution/constants/workflow-agent-registry-tool-categories.const';
import { type AgentExecutionResult } from 'src/engine/metadata-modules/ai/ai-agent-execution/types/agent-execution-result.type';
import { AGENT_CONFIG } from 'src/engine/metadata-modules/ai/ai-agent/constants/agent-config.const';
import {
  buildWorkflowAgentSystemPrompt,
  getWorkflowOutputGeneratorPrompt,
} from 'src/engine/metadata-modules/ai/ai-agent/constants/agent-system-prompts.const';
import { type AgentEntity } from 'src/engine/metadata-modules/ai/ai-agent/entities/agent.entity';
import { repairToolCall } from 'src/engine/metadata-modules/ai/ai-agent/utils/repair-tool-call.util';
import { NATIVE_WEB_SEARCH_COST_PER_CALL_DOLLARS } from 'src/engine/metadata-modules/ai/ai-billing/constants/native-web-search-cost-per-call-dollars';
import { AiBillingService } from 'src/engine/metadata-modules/ai/ai-billing/services/ai-billing.service';
import { convertDollarsToBillingCredits } from 'src/engine/metadata-modules/ai/ai-billing/utils/convert-dollars-to-billing-credits.util';
import { countNativeWebSearchCallsFromSteps } from 'src/engine/metadata-modules/ai/ai-billing/utils/count-native-web-search-calls-from-steps.util';
import {
  extractCacheCreationTokens,
  extractCacheCreationTokensFromSteps,
} from 'src/engine/metadata-modules/ai/ai-billing/utils/extract-cache-creation-tokens.util';
import { mergeLanguageModelUsage } from 'src/engine/metadata-modules/ai/ai-billing/utils/merge-language-model-usage.util';
import { getCallLevelProviderOptions } from 'src/engine/metadata-modules/ai/ai-chat/utils/provider-options.util';
import { DecisionsService } from 'src/engine/metadata-modules/ai/ai-decisions/services/decisions.service';
import { isDecisionModelId } from 'src/engine/metadata-modules/ai/ai-decisions/utils/is-decision-model-id.util';
import {
  isDecisionOnlyAgentSchema,
  mapAgentSchemaToDecisionQuestions,
} from 'src/engine/metadata-modules/ai/ai-decisions/utils/map-decision-schema-to-questions.util';
import { mapDecisionAnswersToRecord } from 'src/engine/metadata-modules/ai/ai-decisions/utils/map-decision-answers-to-record.util';
import { AI_TELEMETRY_CONFIG } from 'src/engine/metadata-modules/ai/ai-models/constants/ai-telemetry.const';
import { AiModelConfigService } from 'src/engine/metadata-modules/ai/ai-models/services/ai-model-config.service';
import { AiModelRegistryService } from 'src/engine/metadata-modules/ai/ai-models/services/ai-model-registry.service';
import { NativeToolBinderService } from 'src/engine/metadata-modules/ai/ai-models/services/native-tool-binder.service';
import { type ModelId } from 'src/engine/metadata-modules/ai/ai-models/types/model-id.type';
import { type NativeModelToolOptions } from 'src/engine/metadata-modules/ai/ai-models/types/native-model-tool-options.type';
import {
  AiException,
  AiExceptionCode,
} from 'src/engine/metadata-modules/ai/ai.exception';
import { RoleTargetEntity } from 'src/engine/metadata-modules/role-target/role-target.entity';
import { type RolePermissionConfig } from 'src/engine/twenty-orm/types/role-permission-config';
import { InjectWorkspaceScopedRepository } from 'src/engine/twenty-orm/workspace-scoped-repository/inject-workspace-scoped-repository.decorator';
import { WorkspaceScopedRepository } from 'src/engine/twenty-orm/workspace-scoped-repository/workspace-scoped-repository';

// One extra structured-output attempt. A parse miss is sampling noise;
// the tool loop has already run and must not run again.
const STRUCTURED_OUTPUT_PARSE_RETRY_LIMIT = 1;

const isTimeoutError = (error: unknown): boolean =>
  typeof error === 'object' &&
  error !== null &&
  'name' in error &&
  error.name === 'TimeoutError';

const EMPTY_USAGE: LanguageModelUsage = {
  inputTokens: 0,
  outputTokens: 0,
  totalTokens: 0,
  inputTokenDetails: {
    noCacheTokens: 0,
    cacheReadTokens: 0,
    cacheWriteTokens: 0,
  },
  outputTokenDetails: {
    textTokens: 0,
    reasoningTokens: 0,
  },
};

// Agent execution within workflows uses registry tools plus native model tools.
// Workflow registry tools are intentionally excluded to avoid circular
// dependencies and recursive workflow execution.
@Injectable()
export class AgentAsyncExecutorService {
  private readonly logger = new Logger(AgentAsyncExecutorService.name);

  constructor(
    private readonly aiModelRegistryService: AiModelRegistryService,
    private readonly aiModelConfigService: AiModelConfigService,
    private readonly toolRegistry: ToolRegistryService,
    private readonly nativeToolBinder: NativeToolBinderService,
    private readonly aiBillingService: AiBillingService,
    private readonly metricsService: MetricsService,
    private readonly decisionsService: DecisionsService,
    @InjectWorkspaceScopedRepository(RoleTargetEntity)
    private readonly roleTargetRepository: WorkspaceScopedRepository<RoleTargetEntity>,
    @InjectRepository(WorkspaceEntity)
    private readonly workspaceRepository: Repository<WorkspaceEntity>,
  ) {}

  private async getAgentRoleId(
    agentId: string,
    workspaceId: string,
  ): Promise<string | undefined> {
    const roleTarget = await this.roleTargetRepository.findOne(workspaceId, {
      where: {
        agentId,
      },
      select: ['roleId'],
    });

    return roleTarget?.roleId;
  }

  async executeAgent({
    agent,
    userPrompt,
    actorContext,
    authContext,
    workspaceId,
    userWorkspaceId,
    operationType = UsageOperationType.AI_WORKFLOW_TOKEN,
  }: {
    agent: AgentEntity | null;
    userPrompt: string;
    actorContext?: ActorMetadata;
    authContext?: WorkspaceAuthContext;
    workspaceId: string;
    userWorkspaceId?: string | null;
    operationType?: UsageOperationType;
  }): Promise<AgentExecutionResult> {
    let resolvedModelId: string = agent?.modelId ?? AUTO_SELECT_SMART_MODEL_ID;
    let accumulatedUsage: LanguageModelUsage = EMPTY_USAGE;
    let cacheCreationTokens = 0;
    let nativeWebSearchCallCount = 0;
    let executionSteps: StepResult<ToolSet>[] = [];

    try {
      const usesDecisionStructuredOutput = isDecisionModelId(agent?.modelId);

      let requestedModelId = usesDecisionStructuredOutput
        ? AUTO_SELECT_SMART_MODEL_ID
        : (agent?.modelId ?? AUTO_SELECT_SMART_MODEL_ID);

      if (agent && !usesDecisionStructuredOutput) {
        const workspace = await this.workspaceRepository.findOneBy({
          id: agent.workspaceId,
        });

        if (workspace) {
          requestedModelId =
            this.aiModelRegistryService.resolveAvailableModelId(
              agent.modelId,
              workspace,
            );
        }
      }

      const registeredModel =
        await this.aiModelRegistryService.resolveModelForAgentInWorkspace(
          { modelId: requestedModelId },
          workspaceId,
        );

      // Bill tools/chat against the resolved chat model; decisions are evaluation-only.
      resolvedModelId = registeredModel.modelId;
      const outputModelId = usesDecisionStructuredOutput
        ? (agent?.modelId ?? this.decisionsService.getDefaultModelId())
        : registeredModel.modelId;

      await this.aiBillingService.assertHasAvailableCreditsOrThrow(
        workspaceId,
        registeredModel.modelId as ModelId,
      );

      let tools: ToolSet = {};
      let providerOptions = getCallLevelProviderOptions({
        sdkPackage: registeredModel.sdkPackage,
        providerOptions: undefined,
        promptCacheKey: agent?.id,
      });

      if (agent) {
        const agentRoleId = await this.getAgentRoleId(
          agent.id,
          agent.workspaceId,
        );

        const nativeModelToolOptions: NativeModelToolOptions = {
          webSearch: agent.modelConfiguration?.webSearch?.enabled === true,
          twitterSearch:
            agent.modelConfiguration?.twitterSearch?.enabled === true,
        };

        let registryTools: ToolSet = {};

        // Workflow agent registry tools are scoped exclusively by the agent
        // permission-tab role. No role means no registry tools.
        if (isDefined(agentRoleId)) {
          const agentRolePermissionConfig: RolePermissionConfig = {
            intersectionOf: [agentRoleId],
          };

          const toolProviderContext: ToolProviderContext = {
            workspaceId: agent.workspaceId,
            roleId: agentRoleId,
            rolePermissionConfig: agentRolePermissionConfig,
            authContext,
            actorContext,
            userId:
              isDefined(authContext) && isUserAuthContext(authContext)
                ? authContext.user.id
                : undefined,
            userWorkspaceId:
              isDefined(authContext) && isUserAuthContext(authContext)
                ? authContext.userWorkspaceId
                : undefined,
            toolConfigs: agent.toolConfigs ?? {},
          };

          registryTools = await this.toolRegistry.getToolsByCategories(
            toolProviderContext,
            {
              categories: WORKFLOW_AGENT_REGISTRY_TOOL_CATEGORIES,
              excludeTools: [...WORKFLOW_AGENT_EXCLUDED_TOOL_NAMES],
              wrapWithErrorContext: false,
            },
          );
        }

        const nativeTools = this.nativeToolBinder.bind(
          registeredModel,
          nativeModelToolOptions,
        );

        tools = {
          ...registryTools,
          ...nativeTools,
        };

        providerOptions = getCallLevelProviderOptions({
          sdkPackage: registeredModel.sdkPackage,
          providerOptions:
            this.aiModelConfigService.getReasoningProviderOptions(
              registeredModel,
            ),
          promptCacheKey: agent?.id,
        });
      }

      const hasTools = Object.keys(tools).length > 0;

      this.logger.log(`Generated ${Object.keys(tools).length} tools for agent`);

      let hasNoMoreAvailableCredits = false;

      const modelConfig = this.aiModelRegistryService.getEffectiveModelConfig(
        registeredModel.modelId,
      );

      const systemPrompt = buildWorkflowAgentSystemPrompt({
        agentPrompt: agent ? agent.prompt : '',
        hasTools,
      });

      const textResponse = await generateText({
        system: systemPrompt,
        tools,
        model: registeredModel.model,
        prompt: userPrompt,
        maxOutputTokens: modelConfig.maxOutputTokens,
        timeout: {
          totalMs: AGENT_CONFIG.LLM_TOOL_LOOP_TIMEOUT_MS,
          stepMs: AGENT_CONFIG.LLM_STEP_TIMEOUT_MS,
        },
        stopWhen: (step) =>
          stepCountIs(AGENT_CONFIG.MAX_STEPS)(step) ||
          hasNoMoreAvailableCredits,
        providerOptions,
        experimental_telemetry: AI_TELEMETRY_CONFIG,
        experimental_onToolCallFinish: (event) => {
          this.metricsService.recordHistogram({
            key: MetricsKeys.WorkflowAgentToolExecutionDurationMs,
            value: event.durationMs,
            unit: 'ms',
            attributes: {
              model: registeredModel.modelId,
              tool: getToolMetricName(event.toolCall.toolName),
            },
            bucketBoundaries: TOOL_EXECUTION_DURATION_MS_BUCKET_BOUNDARIES,
          });
        },
        onStepFinish: async (step) => {
          const { hasNoMoreAvailableCredits: stepHasNoMoreAvailableCredits } =
            await this.aiBillingService.decrementAndCheckAvailableCredits(
              registeredModel.modelId,
              {
                usage: step.usage,
                cacheCreationTokens: extractCacheCreationTokens(
                  step.providerMetadata,
                ),
              },
              workspaceId,
            );

          if (stepHasNoMoreAvailableCredits) {
            hasNoMoreAvailableCredits = true;
          }

          for (const part of step.content) {
            if (part.type !== 'tool-result' && part.type !== 'tool-error') {
              continue;
            }

            const succeeded =
              part.type === 'tool-result' &&
              isToolOutputSuccessful(part.output);

            const toolAttributes = {
              model: registeredModel.modelId,
              tool: getToolMetricName(part.toolName),
            };

            this.metricsService.incrementCounterBy({
              key: succeeded
                ? MetricsKeys.WorkflowAgentToolExecutionSucceeded
                : MetricsKeys.WorkflowAgentToolExecutionFailed,
              amount: 1,
              attributes: toolAttributes,
            });

            this.metricsService.recordHistogram({
              key: MetricsKeys.WorkflowAgentToolOutputTokens,
              value: estimateToolOutputTokens(
                part.type === 'tool-result' ? part.output : part.error,
              ),
              unit: 'token',
              attributes: toolAttributes,
              bucketBoundaries: TOOL_OUTPUT_TOKENS_BUCKET_BOUNDARIES,
            });
          }
        },
        experimental_repairToolCall: async ({
          toolCall,
          tools: toolsForRepair,
          inputSchema,
          error,
        }) => {
          return repairToolCall({
            toolCall,
            tools: toolsForRepair,
            inputSchema,
            error,
            model: registeredModel.model,
          });
        },
      });

      accumulatedUsage = textResponse.usage;
      cacheCreationTokens = extractCacheCreationTokensFromSteps(
        textResponse.steps,
      );
      nativeWebSearchCallCount = countNativeWebSearchCallsFromSteps(
        textResponse.steps,
      );
      executionSteps = textResponse.steps;

      const agentSchema =
        agent?.responseFormat?.type === 'json'
          ? agent.responseFormat.schema
          : undefined;

      let result: object = { response: textResponse.text };

      if (agentSchema) {
        if (usesDecisionStructuredOutput) {
          if (!isDecisionOnlyAgentSchema(agentSchema)) {
            throw new AiException(
              'Decision models only support boolean/number agent response schemas. Remove string fields or use a chat model.',
              AiExceptionCode.AGENT_EXECUTION_FAILED,
            );
          }

          if (!this.decisionsService.isConfigured()) {
            throw new AiException(
              'OPENROUTER_API_KEY is required to run agents with a decision model.',
              AiExceptionCode.AGENT_EXECUTION_FAILED,
            );
          }

          const evaluationResult = await this.decisionsService.evaluate({
            model: agent?.modelId,
            state: {
              executionResults: textResponse.text,
              userPrompt,
            },
            questions: mapAgentSchemaToDecisionQuestions(
              agentSchema,
              getWorkflowOutputGeneratorPrompt(hasTools),
            ),
          });

          result = mapDecisionAnswersToRecord(evaluationResult.answers);
        } else {
          const structuredOutputPrompt = `Based on the following execution results, generate the structured output according to the schema:

                 Execution Results: ${textResponse.text}

                 Please generate the structured output based on the execution results and context above.`;
          const structuredProviderOptions = getCallLevelProviderOptions({
            sdkPackage: registeredModel.sdkPackage,
            providerOptions:
              this.aiModelConfigService.getReasoningProviderOptions(
                registeredModel,
              ),
            promptCacheKey: agent?.id,
          });

          let structuredResult:
            | Awaited<ReturnType<typeof generateText>>
            | undefined;
          let failedStructuredUsage = EMPTY_USAGE;

          for (
            let attempt = 0;
            attempt <= STRUCTURED_OUTPUT_PARSE_RETRY_LIMIT;
            attempt++
          ) {
            try {
              structuredResult = await generateText({
                system: getWorkflowOutputGeneratorPrompt(hasTools),
                model: registeredModel.model,
                prompt: structuredOutputPrompt,
                output: Output.object({ schema: jsonSchema(agentSchema) }),
                maxOutputTokens: modelConfig.maxOutputTokens,
                timeout: AGENT_CONFIG.LLM_STRUCTURED_OUTPUT_TIMEOUT_MS,
                providerOptions: structuredProviderOptions,
                experimental_telemetry: AI_TELEMETRY_CONFIG,
                onStepFinish: async (step) => {
                  const {
                    hasNoMoreAvailableCredits: stepHasNoMoreAvailableCredits,
                  } =
                    await this.aiBillingService.decrementAndCheckAvailableCredits(
                      registeredModel.modelId,
                      {
                        usage: step.usage,
                        cacheCreationTokens: extractCacheCreationTokens(
                          step.providerMetadata,
                        ),
                      },
                      workspaceId,
                    );

                  if (stepHasNoMoreAvailableCredits) {
                    hasNoMoreAvailableCredits = true;
                  }
                },
              });
              break;
            } catch (error) {
              if (NoObjectGeneratedError.isInstance(error)) {
                if (isDefined(error.usage)) {
                  failedStructuredUsage = mergeLanguageModelUsage(
                    failedStructuredUsage,
                    error.usage,
                  );
                }

                if (attempt < STRUCTURED_OUTPUT_PARSE_RETRY_LIMIT) {
                  this.logger.warn(
                    `Structured output could not be parsed for agent ${agent?.id ?? 'n/a'}; retrying`,
                  );
                  continue;
                }
              }

              accumulatedUsage = mergeLanguageModelUsage(
                textResponse.usage,
                failedStructuredUsage,
              );
              throw error;
            }
          }

          if (!isDefined(structuredResult)) {
            throw new AiException(
              'Failed to generate structured output from execution results',
              AiExceptionCode.AGENT_EXECUTION_FAILED,
            );
          }

          accumulatedUsage = mergeLanguageModelUsage(
            textResponse.usage,
            mergeLanguageModelUsage(
              failedStructuredUsage,
              structuredResult.usage,
            ),
          );
          executionSteps = [...textResponse.steps, ...structuredResult.steps];

          if (structuredResult.output == null) {
            throw new AiException(
              'Failed to generate structured output from execution results',
              AiExceptionCode.AGENT_EXECUTION_FAILED,
            );
          }

          result = structuredResult.output as object;
        }
      }

      const tokenCostInDollars = this.aiBillingService.calculateCost(
        resolvedModelId,
        { usage: accumulatedUsage, cacheCreationTokens },
      );
      const totalCostInDollars =
        tokenCostInDollars +
        nativeWebSearchCallCount * NATIVE_WEB_SEARCH_COST_PER_CALL_DOLLARS;
      const creditsUsedMicro = Math.round(
        convertDollarsToBillingCredits(totalCostInDollars),
      );

      return {
        result,
        usage: accumulatedUsage,
        cacheCreationTokens,
        nativeWebSearchCallCount,
        hasNoMoreAvailableCredits,
        steps: executionSteps,
        modelId: outputModelId,
        totalCostInDollars,
        creditsUsedMicro,
      };
    } catch (error) {
      if (error instanceof AiException) {
        throw error;
      }
      // AbortSignal timeouts surface as DOMException, which is not an Error
      // in every runtime, so the message would otherwise be lost.
      if (isTimeoutError(error)) {
        throw new AiException(
          'Agent execution timed out waiting for the model provider',
          AiExceptionCode.AGENT_EXECUTION_FAILED,
        );
      }

      throw new AiException(
        error instanceof Error ? error.message : 'Agent execution failed',
        AiExceptionCode.AGENT_EXECUTION_FAILED,
      );
    } finally {
      const modelId = resolvedModelId;
      const costInDollars = this.aiBillingService.calculateCost(modelId, {
        usage: accumulatedUsage,
        cacheCreationTokens,
      });
      const creditsUsedMicro = Math.round(
        convertDollarsToBillingCredits(costInDollars),
      );
      const totalTokens =
        (accumulatedUsage.inputTokens ?? 0) +
        (accumulatedUsage.outputTokens ?? 0) +
        cacheCreationTokens;

      void this.aiBillingService.emitAiTokenUsageEvent(
        workspaceId,
        creditsUsedMicro,
        totalTokens,
        modelId,
        operationType,
        agent?.id ?? null,
        userWorkspaceId,
      );

      void this.aiBillingService.billNativeWebSearchUsage(
        nativeWebSearchCallCount,
        workspaceId,
        modelId,
        userWorkspaceId,
      );
    }
  }
}
