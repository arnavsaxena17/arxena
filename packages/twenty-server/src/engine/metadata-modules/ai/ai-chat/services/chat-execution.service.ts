import { Injectable, Logger } from '@nestjs/common';
import { type ToolProgressStreamEmitter } from 'src/engine/core-modules/tool-provider/interfaces/tool-progress-stream-emitter.type';

import { isNonEmptyString } from '@sniptt/guards';
import {
  convertToModelMessages,
  hasToolCall,
  stepCountIs,
  streamText,
  zodSchema,
  type LanguageModelUsage,
  type StepResult,
  type SystemModelMessage,
  type ToolSet,
} from 'ai';
import {
  PAUSING_TOOL_NAMES,
  PROJECT_HANDOVER_MESSAGE_PREFIX,
  ToolCategory,
  type ExtendedUIMessage,
} from 'twenty-shared/ai';
import { type APP_LOCALES } from 'twenty-shared/translations';
import { AppPath, FileFolder } from 'twenty-shared/types';
import { getAppPath, isDefined } from 'twenty-shared/utils';

import { AI_LATENCY_MS_BUCKET_BOUNDARIES } from 'src/engine/core-modules/metrics/constants/ai-latency-ms-bucket-boundaries.constant';
import { TOOL_EXECUTION_DURATION_MS_BUCKET_BOUNDARIES } from 'src/engine/core-modules/metrics/constants/tool-execution-duration-ms-bucket-boundaries.constant';
import { TOOL_OUTPUT_TOKENS_BUCKET_BOUNDARIES } from 'src/engine/core-modules/metrics/constants/tool-output-tokens-bucket-boundaries.constant';
import { MetricsService } from 'src/engine/core-modules/metrics/metrics.service';
import { MetricsKeys } from 'src/engine/core-modules/metrics/types/metrics-keys.type';
import { UsageOperationType } from 'src/engine/core-modules/usage/enums/usage-operation-type.enum';

import { type CodeExecutionStreamEmitter } from 'src/engine/core-modules/tool-provider/interfaces/code-execution-stream-emitter.type';

import {
  getAgentHiddenSearchToolNames,
  resolveSearchToolsConfig,
} from 'src/engine/core-modules/arxena-tools/utils/search-tools-config.util';
import { CodeInterpreterService } from 'src/engine/core-modules/code-interpreter/code-interpreter.service';
import { WorkspaceDomainsService } from 'src/engine/core-modules/domain/workspace-domains/services/workspace-domains.service';
import { ExceptionHandlerService } from 'src/engine/core-modules/exception-handler/exception-handler.service';
import { FileService } from 'src/engine/core-modules/file/services/file.service';
import { getPreloadToolNames } from 'src/engine/core-modules/tool-provider/constants/common-preload-tools.const';
import { SOURCING_TOOL_NAME_SET } from 'src/engine/core-modules/tool-provider/constants/sourcing-tool-names.const';
import { CLIENT_AGENT_TOOL_NAMES } from 'src/engine/core-modules/tool-provider/constants/client-agent-tool-names.const';
import { ToolRegistryService } from 'src/engine/core-modules/tool-provider/services/tool-registry.service';
import {
  EXECUTE_TOOL_TOOL_NAME,
  GET_TOOL_CATALOG_TOOL_NAME,
  LEARN_TOOLS_TOOL_NAME,
  LOAD_SKILL_TOOL_NAME,
  createGetToolCatalogTool,
  getToolCatalogInputSchema,
} from 'src/engine/core-modules/tool-provider/tools';
import { buildCoreToolSet } from 'src/engine/core-modules/tool-provider/tools/build-core-tool-set.util';
import { createLinkedinChannelSkillNote } from 'src/engine/core-modules/tool-provider/tools/load-skill.tool';
import { estimateToolOutputTokens } from 'src/engine/core-modules/tool-provider/utils/estimate-tool-output-tokens.util';
import { getToolMetricName } from 'src/engine/core-modules/tool-provider/utils/get-tool-metric-name.util';
import { isToolOutputSuccessful } from 'src/engine/core-modules/tool-provider/utils/is-tool-output-successful.util';
import { resolveToolName } from 'src/engine/core-modules/tool-provider/utils/resolve-tool-name.util';
import { TwentyConfigService } from 'src/engine/core-modules/twenty-config/twenty-config.service';
import { type WorkspaceEntity } from 'src/engine/core-modules/workspace/workspace.entity';
import {
  ASK_QUESTION_TOOL_NAME,
  createAskQuestionTool,
} from 'src/engine/metadata-modules/ai/ai-agent-execution/pausing-tools/ask-question.pausing-tool';
import {
  PROPOSE_TOOL_CALL_TOOL_NAME,
  createProposeToolCallTool,
} from 'src/engine/metadata-modules/ai/ai-agent-execution/pausing-tools/propose-tool-call.pausing-tool';
import {
  REQUEST_FORM_TOOL_NAME,
  createRequestFormTool,
} from 'src/engine/metadata-modules/ai/ai-agent-execution/pausing-tools/request-form.pausing-tool';
import {
  WAIT_FOR_DURATION_TOOL_NAME,
  createWaitForDurationTool,
  type AgentWaitSlot,
} from 'src/engine/metadata-modules/ai/ai-agent-execution/pausing-tools/wait-tools/create-wait-for-duration.tool';
import { AgentActorContextService } from 'src/engine/metadata-modules/ai/ai-agent-execution/services/agent-actor-context.service';
import {
  RUN_SUBAGENT_TOOL_NAME,
  createRunSubagentTool,
} from 'src/engine/metadata-modules/ai/ai-agent-execution/subagent-tools/run-subagent.tool';
import { finalizeDanglingToolParts } from 'src/engine/metadata-modules/ai/ai-agent-execution/utils/finalize-dangling-tool-parts.util';
import { guideUncallableToolCallsToMetaTool } from 'src/engine/metadata-modules/ai/ai-agent-execution/utils/guide-uncallable-tool-calls-to-meta-tool.util';
import { AGENT_CONFIG } from 'src/engine/metadata-modules/ai/ai-agent/constants/agent-config.const';
import { BrowsingContextType } from 'src/engine/metadata-modules/ai/ai-agent/types/browsingContext.type';
import { repairToolCall } from 'src/engine/metadata-modules/ai/ai-agent/utils/repair-tool-call.util';
import { AiBillingService } from 'src/engine/metadata-modules/ai/ai-billing/services/ai-billing.service';
import { convertDollarsToBillingCredits } from 'src/engine/metadata-modules/ai/ai-billing/utils/convert-dollars-to-billing-credits.util';
import { countNativeWebSearchCallsFromSteps } from 'src/engine/metadata-modules/ai/ai-billing/utils/count-native-web-search-calls-from-steps.util';
import {
  extractCacheCreationTokens,
  extractCacheCreationTokensFromSteps,
} from 'src/engine/metadata-modules/ai/ai-billing/utils/extract-cache-creation-tokens.util';
import { CAMPAIGN_FIND_RULES } from 'src/engine/metadata-modules/ai/ai-chat/constants/campaign-find-rules.const';
import { buildSeededOutreachWorkflowInventoryLines } from 'src/engine/metadata-modules/ai/ai-chat/constants/chat-intent-skills.const';
import { OUTREACH_ACTION_RULES } from 'src/engine/metadata-modules/ai/ai-chat/constants/outreach-action-rules.const';
import { WHATSAPP_MAX_WAIT_MINUTES } from 'src/engine/metadata-modules/ai/ai-chat/constants/whatsapp-max-wait-minutes.constant';
import { MessagePruningService } from 'src/engine/metadata-modules/ai/ai-chat/services/message-pruning.service';
import { ProjectThreadContextService } from 'src/engine/metadata-modules/ai/ai-chat/services/project-thread-context.service';
import { SystemPromptBuilderService } from 'src/engine/metadata-modules/ai/ai-chat/services/system-prompt-builder.service';
import { type ExtractedFile } from 'src/engine/metadata-modules/ai/ai-chat/types/extracted-file.type';
import {
  buildInputTokenBreakdown,
  estimateToolDefinitionTokens,
  formatInputTokenBreakdown,
  isTokenBreakdownLoggingEnabled,
  type InputTokenBreakdown,
} from 'src/engine/metadata-modules/ai/ai-chat/utils/build-input-token-breakdown.util';
import { compactHistoryForModel } from 'src/engine/metadata-modules/ai/ai-chat/utils/compact-history-for-model.util';
import { extractCodeInterpreterFiles } from 'src/engine/metadata-modules/ai/ai-chat/utils/extract-code-interpreter-files.util';
import {
  formatContentPartsForLog,
  formatMessagesForLog,
  formatToolSetForLog,
} from 'src/engine/metadata-modules/ai/ai-chat/utils/format-messages-for-log.util';
import { injectMessageTimestamps } from 'src/engine/metadata-modules/ai/ai-chat/utils/inject-message-timestamps.util';
import { inlineFilePartsForModel } from 'src/engine/metadata-modules/ai/ai-chat/utils/inline-file-parts-for-model.util';
import {
  getCacheProviderOptions,
  getCallLevelProviderOptions,
  injectCacheBreakpoint,
} from 'src/engine/metadata-modules/ai/ai-chat/utils/provider-options.util';
import { replaceUnsupportedFileParts } from 'src/engine/metadata-modules/ai/ai-chat/utils/replace-unsupported-file-parts.util';
import { getPausingToolNamesForChannel } from 'src/engine/metadata-modules/ai/ai-chat/utils/get-pausing-tool-names-for-channel.util';
import { shouldIncludeOutreachActionRules } from 'src/engine/metadata-modules/ai/ai-chat/utils/should-include-outreach-action-rules.util';
import { AI_TELEMETRY_CONFIG } from 'src/engine/metadata-modules/ai/ai-models/constants/ai-telemetry.const';
import { AiModelConfigService } from 'src/engine/metadata-modules/ai/ai-models/services/ai-model-config.service';
import { AiModelRegistryService } from 'src/engine/metadata-modules/ai/ai-models/services/ai-model-registry.service';
import { NativeToolBinderService } from 'src/engine/metadata-modules/ai/ai-models/services/native-tool-binder.service';
import { type AiModelConfig } from 'src/engine/metadata-modules/ai/ai-models/types/ai-model-config.type';
import { getNativeModelCapabilities } from 'src/engine/metadata-modules/ai/ai-models/utils/get-native-model-capabilities.util';
import {
  AiException,
  AiExceptionCode,
} from 'src/engine/metadata-modules/ai/ai.exception';
import { SkillService } from 'src/engine/metadata-modules/skill/skill.service';
import { SubagentRunStoreService } from 'src/engine/metadata-modules/ai/ai-agent-execution/subagent-tools/subagent-run-store.service';
import { isSubagentOnlySkill } from 'src/engine/workspace-manager/twenty-standard-application/utils/skill-metadata/skill-library';

const CLIENT_AGENT_TOOL_NAME_SET = new Set<string>(CLIENT_AGENT_TOOL_NAMES);

export type ChatExecutionOptions = {
  workspace: WorkspaceEntity;
  userWorkspaceId: string;
  threadId?: string;
  streamId?: string;
  turnId?: string;
  messages: ExtendedUIMessage[];
  browsingContext: BrowsingContextType | null;
  onCodeExecutionUpdate?: CodeExecutionStreamEmitter;
  onToolProgress?: ToolProgressStreamEmitter;
  onCompaction?: () => void;
  modelId?: string;
  abortSignal?: AbortSignal;
  conversationSizeTokens: number;
  systemPromptOverride?: string | null;
};

export type ChatExecutionResult = {
  stream: ReturnType<typeof streamText>;
  modelConfig: AiModelConfig;
  hasNoMoreAvailableCredits: () => boolean;
};

@Injectable()
export class ChatExecutionService {
  private readonly logger = new Logger(ChatExecutionService.name);

  constructor(
    private readonly toolRegistry: ToolRegistryService,
    private readonly skillService: SkillService,
    private readonly aiModelRegistryService: AiModelRegistryService,
    private readonly aiModelConfigService: AiModelConfigService,
    private readonly aiBillingService: AiBillingService,
    private readonly agentActorContextService: AgentActorContextService,
    private readonly workspaceDomainsService: WorkspaceDomainsService,
    private readonly codeInterpreterService: CodeInterpreterService,
    private readonly systemPromptBuilder: SystemPromptBuilderService,
    private readonly exceptionHandlerService: ExceptionHandlerService,
    private readonly nativeToolBinder: NativeToolBinderService,
    private readonly messagePruningService: MessagePruningService,
    private readonly metricsService: MetricsService,
    private readonly fileService: FileService,
    private readonly twentyConfigService: TwentyConfigService,
    private readonly projectThreadContextService: ProjectThreadContextService,
    private readonly subagentRunStoreService: SubagentRunStoreService,
  ) {}

  async streamChat({
    workspace,
    userWorkspaceId,
    threadId,
    streamId,
    turnId,
    messages,
    browsingContext,
    onCodeExecutionUpdate,
    onToolProgress,
    onCompaction,
    modelId,
    abortSignal,
    conversationSizeTokens,
    systemPromptOverride,
  }: ChatExecutionOptions): Promise<ChatExecutionResult> {
    this.logger.log(
      `[AI_CHAT] start workspaceId=${workspace.id} ` +
        `userWorkspaceId=${userWorkspaceId} threadId=${threadId ?? 'none'} ` +
        `streamId=${streamId ?? 'none'} turnId=${turnId ?? 'none'} ` +
        `messageCount=${messages.length} conversationSizeTokens=${conversationSizeTokens} ` +
        `modelId=${modelId ?? 'workspace.smartModel'} ` +
        `browsingContext=${browsingContext?.type ?? 'none'}`,
    );

    const { actorContext, roleId, userId, userContext, workspaceMemberId } =
      await this.agentActorContextService.buildUserAndAgentActorContext(
        userWorkspaceId,
        workspace.id,
      );

    const locale = userContext.locale as keyof typeof APP_LOCALES;

    this.logger.log(
      `[AI_CHAT] actorContext roleId=${roleId} userId=${userId} ` +
        `locale=${locale} timezone=${userContext.timezone}`,
    );

    // WhatsApp has no page to read a project from, so a project thread's
    // project comes from the thread itself. Without this the tools see no
    // projectId and refuse every tab write, even though the thread is about
    // one project.
    const ownThreadProjectId = isDefined(threadId)
      ? await this.projectThreadContextService.getThreadProjectId(threadId)
      : null;
    const whatsappThreadProjectId =
      browsingContext?.type === 'whatsapp' ? ownThreadProjectId : null;

    const isClientLane =
      browsingContext?.type === 'whatsapp' && browsingContext.lane === 'client';
    const clientContactId = isClientLane
      ? (browsingContext.clientContactId ??
        (isDefined(threadId)
          ? await this.projectThreadContextService.getThreadClientContactId(
              threadId,
            )
          : null))
      : null;

    // Ad hoc work has no project of its own, but every search tool needs one to
    // write its tab. Default it to the workspace's Desk project instead of
    // making the agent ask which project a one-off lookup belongs to. A page or
    // thread that already names a project keeps its own.
    const pageProjectId =
      browsingContext?.type === 'outreachCommand'
        ? browsingContext.projectId
        : browsingContext?.type === 'recordPage' &&
            browsingContext.objectNameSingular === 'project'
          ? browsingContext.recordId
          : null;

    // A project thread is about its project wherever the user is browsing,
    // including one opened from the desk chat's "Continue in" link
    const threadProjectId = ownThreadProjectId ?? pageProjectId;

    // The campaign page is the one place the user picks the project, so it
    // keeps asking instead of silently defaulting to Desk.
    const deskProjectId =
      isNonEmptyString(threadProjectId) ||
      browsingContext?.type === 'outreachCommand'
        ? null
        : await this.projectThreadContextService.getOrCreateDeskProjectId(
            workspace.id,
            workspaceMemberId,
          );

    const toolContext = {
      workspaceId: workspace.id,
      roleId,
      actorContext,
      userId,
      userWorkspaceId,
      threadId,
      turnId,
      // Search tools write the project tab when the model omits projectId
      projectId: threadProjectId ?? deskProjectId ?? undefined,
      clientContactId,
      lane: isClientLane ? ('client' as const) : ('recruiter' as const),
      channel:
        browsingContext?.type === 'whatsapp'
          ? ('whatsapp' as const)
          : ('web' as const),
      locale,
      onCodeExecutionUpdate,
      onToolProgress,
    };

    const fullToolCatalog = await this.toolRegistry.buildToolIndex(
      workspace.id,
      roleId,
      {
        userId,
        userWorkspaceId,
        locale,
        clientContactId,
        lane: isClientLane ? 'client' : 'recruiter',
      },
    );

    // The client lane is a hard allowlist: only the client tools exist for the
    // model. run_subagent, execute_tool and get_tool_catalog are deliberately
    // absent because any of them would let the model reach recruiter tools.
    const toolCatalog = isClientLane
      ? fullToolCatalog.filter((entry) =>
          CLIENT_AGENT_TOOL_NAME_SET.has(entry.name),
        )
      : fullToolCatalog;

    const skillCatalog = isClientLane
      ? []
      : await this.skillService.findAllFlatSkills(workspace.id);

    const arxenaCount = toolCatalog.filter(
      (entry) => entry.category === ToolCategory.ARXENA,
    ).length;
    const externalMcpCount = toolCatalog.filter(
      (entry) => entry.category === ToolCategory.EXTERNAL_MCP,
    ).length;

    const searchToolsConfig = resolveSearchToolsConfig(
      this.twentyConfigService,
    );
    // Disabled and superseded search tools: the agent searches through
    // run_sourcing_query
    const disabledSearchToolNames = new Set(
      getAgentHiddenSearchToolNames(searchToolsConfig),
    );
    // Sourcing runs in the sourcing subagent, so the main agent cannot learn,
    // execute or browse the sourcing tools itself
    const mainAgentExcludedToolNames = new Set([
      ...disabledSearchToolNames,
      ...SOURCING_TOOL_NAME_SET,
    ]);
    const preloadedToolNameList = isClientLane
      ? []
      : getPreloadToolNames(mainAgentExcludedToolNames);

    this.logger.log(
      `[AI_CHAT] catalogs tools=${toolCatalog.length} skills=${skillCatalog.length} ` +
        `schemas_preloaded=${preloadedToolNameList.length} ` +
        `arxena=${arxenaCount} external_mcp=${externalMcpCount} ` +
        `skillNames=[${skillCatalog
          .filter((skill) => !isSubagentOnlySkill(skill.name))
          .map((skill) => skill.name)
          .join(', ')}]`,
      `toolNames=[${toolCatalog.map((tool) => tool.name).join(', ')}]`,
    );

    const preloadedTools = await this.toolRegistry.getToolsByName(
      preloadedToolNameList,
      toolContext,
      { compactOutput: true, spillLargeOutput: true },
    );

    const resolvedModelId = this.aiModelRegistryService.resolveAvailableModelId(
      modelId ?? workspace.smartModel,
      workspace,
    );

    const registeredModel =
      await this.aiModelRegistryService.resolveModelForAgentInWorkspace(
        { modelId: resolvedModelId },
        workspace.id,
      );

    const modelConfig = this.aiModelRegistryService.getEffectiveModelConfig(
      registeredModel.modelId,
    );

    this.logger.log(
      `[AI_CHAT] model resolvedModelId=${resolvedModelId} ` +
        `registeredModelId=${registeredModel.modelId} ` +
        `sdkPackage=${registeredModel.sdkPackage} ` +
        `contextWindowTokens=${modelConfig.contextWindowTokens} ` +
        `modalities=[${(modelConfig.modalities ?? []).join(', ')}]`,
    );

    // Native and action search may both be bound here; the model picks at runtime.
    const nativeCapabilities = getNativeModelCapabilities(
      registeredModel.sdkPackage,
    );
    const nativeTools = this.nativeToolBinder.bind(registeredModel, {
      webSearch: nativeCapabilities?.webSearch === true,
      twitterSearch: nativeCapabilities?.twitterSearch === true,
    });

    this.logger.log(
      `[AI_CHAT] nativeCapabilities webSearch=${nativeCapabilities?.webSearch === true} ` +
        `twitterSearch=${nativeCapabilities?.twitterSearch === true} ` +
        `nativeTools=[${Object.keys(nativeTools).join(', ')}] ` +
        `preloadedTools=[${Object.keys(preloadedTools).join(', ')}]`,
    );

    // Tools the model can call directly: preloaded registry tools (already
    // serialized by the hydrator) plus SDK-native tools (opaque, never
    // serialized). execute_tool routes discovered tools through the registry.
    const directTools: ToolSet = {
      ...preloadedTools,
      ...nativeTools,
    };

    this.logger.log(
      `[AI_CHAT] nativeTools count=${Object.keys(nativeTools).length} ` +
        `names=[${Object.keys(nativeTools).join(', ')}]\n${formatToolSetForLog(nativeTools)}`,
    );

    const preloadedToolNames = [
      ...Object.keys(preloadedTools),
      ...Object.keys(nativeTools),
      ASK_QUESTION_TOOL_NAME,
      // Listed so the model knows delegation exists without a discovery hop
      RUN_SUBAGENT_TOOL_NAME,
    ];

    // ToolSet is constant for the entire conversation — no mutation.
    // learn_tools returns schemas as text; execute_tool dispatches via the registry.
    const coreTools = buildCoreToolSet({
      toolRegistry: this.toolRegistry,
      toolContext,
      skillService: this.skillService,
      workspaceId: workspace.id,
      excludeTools: mainAgentExcludedToolNames,
      excludeSubagentOnlySkills: true,
      skillNote: createLinkedinChannelSkillNote(() =>
        this.systemPromptBuilder
          .resolveLinkedinConnectedAccountsContext(
            workspace.id,
            workspaceMemberId,
          )
          .then((connectedAccountsContext) =>
            this.systemPromptBuilder.formatLinkedinConnectionStatus(
              connectedAccountsContext,
            ),
          ),
      ),
      outputOptions: { compactOutput: true, spillLargeOutput: true },
      // A screenshot from the computer tool is useless to the model as a URL;
      // hand it the bytes so it can actually see the page.
      loadImage: async ({ fileId, mimeType }) => {
        const fileContent = await this.fileService.getFileContentById({
          fileId,
          workspaceId: workspace.id,
          fileFolder: FileFolder.AgentChat,
        });

        if (!fileContent) {
          return null;
        }

        return {
          data: fileContent.buffer.toString('base64'),
          mediaType: fileContent.mimeType || mimeType,
        };
      },
    });

    // this.logger.log(
    //   `[AI_CHAT] coreTools count=${Object.keys(coreTools).length} ` +
    //     `names=[${Object.keys(coreTools).join(', ')}]\n${formatToolSetForLog(coreTools)}`,
    // );

    const getToolCatalogTool = {
      ...createGetToolCatalogTool(this.toolRegistry, workspace.id, roleId, {
        userId,
        userWorkspaceId,
        excludeTools: mainAgentExcludedToolNames,
      }),
      inputSchema: zodSchema(getToolCatalogInputSchema),
    };

    // Direct tools is the search help center tool.

    const waitSlot: AgentWaitSlot = { isTaken: false };

    // A proposed call runs with the answering person's permissions, through the
    // same registry every other tool goes through
    const executeTool = (args: {
      toolName: string;
      args: Record<string, unknown>;
    }) =>
      this.toolRegistry.resolveAndExecute(
        args.toolName,
        args.args,
        toolContext,
      );

    // WhatsApp has no approval card and no form renderer, so a call to either
    // would park the thread on something the recruiter cannot answer. Only
    // ask_question has a WhatsApp reply path, so only it is exposed there.
    const isWhatsappChannel = browsingContext?.type === 'whatsapp';
    const pausingToolNames = getPausingToolNamesForChannel(
      browsingContext?.type,
    );

    const activeTools: ToolSet = isClientLane
      ? {
          [ASK_QUESTION_TOOL_NAME]: createAskQuestionTool(),
          [WAIT_FOR_DURATION_TOOL_NAME]: createWaitForDurationTool(waitSlot, {
            maxDurationInMinutes: WHATSAPP_MAX_WAIT_MINUTES,
          }),
          ...(await this.toolRegistry.getToolsByName(
            [...CLIENT_AGENT_TOOL_NAME_SET],
            toolContext,
            { compactOutput: true, spillLargeOutput: true },
          )),
        }
      : {
          // ...directTools,
          [ASK_QUESTION_TOOL_NAME]: createAskQuestionTool(),
          ...(pausingToolNames.includes(REQUEST_FORM_TOOL_NAME)
            ? { [REQUEST_FORM_TOOL_NAME]: createRequestFormTool() }
            : {}),
          ...(pausingToolNames.includes(PROPOSE_TOOL_CALL_TOOL_NAME)
            ? {
                [PROPOSE_TOOL_CALL_TOOL_NAME]: createProposeToolCallTool({
                  findTool: async (toolName) =>
                    toolCatalog.find((entry) => entry.name === toolName),
                  executeTool,
                }),
              }
            : {}),
          [WAIT_FOR_DURATION_TOOL_NAME]: createWaitForDurationTool(waitSlot, {
            // WhatsApp cannot hold a turn open past its reply window, so a longer
            // wait would drop the reply. Anything longer belongs in a Task.
            maxDurationInMinutes: isWhatsappChannel
              ? WHATSAPP_MAX_WAIT_MINUTES
              : undefined,
          }),
          // A delegated subagent runs its own tool loop and hands back one answer,
          // so a long narrow job does not spend this conversation's context
          [RUN_SUBAGENT_TOOL_NAME]: createRunSubagentTool({
            subagentRunStore: this.subagentRunStoreService,
            toolRegistry: this.toolRegistry,
            toolContext,
            skillService: this.skillService,
            aiBillingService: this.aiBillingService,
            nativeToolBinder: this.nativeToolBinder,
            resolveModel: async (requestedModelId) => {
              if (!isDefined(requestedModelId)) {
                return registeredModel;
              }

              const isAvailable =
                await this.aiModelRegistryService.isModelAvailableInWorkspace(
                  requestedModelId,
                  workspace.id,
                );

              if (!isAvailable) {
                throw new AiException(
                  `Model ${requestedModelId} is not available in this workspace.`,
                  AiExceptionCode.AGENT_EXECUTION_FAILED,
                );
              }

              return this.aiModelRegistryService.resolveModelForAgentInWorkspace(
                { modelId: requestedModelId },
                workspace.id,
              );
            },
            getProviderOptions: (model) =>
              getCallLevelProviderOptions({
                sdkPackage: model.sdkPackage,
                providerOptions:
                  this.aiModelConfigService.getReasoningProviderOptions(model),
                promptCacheKey: `${threadId ?? 'subagent'}:${RUN_SUBAGENT_TOOL_NAME}`,
              }),
            // The subagent keeps the sourcing tools the main agent is denied
            excludeTools: disabledSearchToolNames,
          }),
          // The prompt tells the model to browse with get_tool_catalog, so Ask AI
          // must expose it like the MCP endpoint does.
          [GET_TOOL_CATALOG_TOOL_NAME]: getToolCatalogTool,
          [LEARN_TOOLS_TOOL_NAME]: coreTools.learnTools,
          [EXECUTE_TOOL_TOOL_NAME]: coreTools.executeTool,
          [LOAD_SKILL_TOOL_NAME]: coreTools.loadSkills,
        };

    this.logger.log(
      `[AI_CHAT] activeTools count=${Object.keys(activeTools).length} ` +
        `names=[${Object.keys(activeTools).join(', ')}]`,
    );

    this.logger.log(
      `[AI_CHAT] activeTools\n\n${formatToolSetForLog(activeTools)}`,
    );

    const isCodeInterpreterEnabled = this.codeInterpreterService.isEnabled();

    let processedMessages: ExtendedUIMessage[] = replaceUnsupportedFileParts(
      messages,
      modelConfig.modalities,
      isCodeInterpreterEnabled,
    );

    let storedFiles: Array<{
      filename: string;
      fileId: string;
    }> = [];

    if (isCodeInterpreterEnabled) {
      const extracted = extractCodeInterpreterFiles(processedMessages);

      processedMessages = extracted.processedMessages;

      if (extracted.extractedFiles.length > 0) {
        storedFiles = await this.storeExtractedFiles(
          extracted.extractedFiles,
          workspace.id,
        );
      }
    }

    this.logger.log(
      `[AI_CHAT] messages afterFileParts messageCount=${processedMessages.length} ` +
        `codeInterpreter=${isCodeInterpreterEnabled} storedFiles=${storedFiles.length}\n` +
        formatMessagesForLog(processedMessages),
    );

    if (isDefined(browsingContext)) {
      const lastUserMessage = [...processedMessages]
        .reverse()
        .find((message) => message.role === 'user');
      const lastUserText = (lastUserMessage?.parts ?? [])
        .map((part) => (part.type === 'text' ? part.text : ''))
        .join(' ');
      const contextString = this.buildContextFromBrowsingContext(
        workspace,
        browsingContext,
        lastUserText,
      );

      this.logger.log(
        `[AI_CHAT] browsingContext type=${browsingContext.type} ` +
          `contextLength=${contextString.length}\n${contextString}`,
      );

      processedMessages = this.injectBrowsingContextIntoLastUserMessage(
        processedMessages,
        contextString,
        browsingContext.type,
      );
    }

    if (browsingContext?.type !== 'whatsapp') {
      const webThreadContext = isDefined(ownThreadProjectId)
        ? await this.buildWebProjectThreadContext(
            workspace,
            ownThreadProjectId,
            ownThreadProjectId !== pageProjectId,
          )
        : isDefined(deskProjectId)
          ? [
              'This is a desk chat: no job project is open.',
              `Ad hoc lookups land in the workspace's Desk project (projectId: ${deskProjectId}), which is already passed to your tools.`,
              "A request to fill a role belongs to a project: check find_many_projects, create_one_project when none covers the role, then call focus_project with a handover (the user's request in their words, what was agreed, open questions, the next step). Then stop: one short line pointing to the Continue link, no funnel or search here.",
            ].join('\n')
          : '';

      if (webThreadContext.length > 0) {
        processedMessages = this.injectBrowsingContextIntoLastUserMessage(
          processedMessages,
          webThreadContext,
          'recordPage',
        );
      }
    }

    // WhatsApp project threads carry no page, so the project is read from the
    // thread itself on every turn, resumed and scheduled turns included
    if (browsingContext?.type === 'whatsapp' && isDefined(threadId)) {
      const threadProjectId = whatsappThreadProjectId;

      if (isClientLane) {
        const clientContext = isDefined(threadProjectId)
          ? await this.projectThreadContextService.buildClientBrief(
              workspace.id,
              threadProjectId,
              clientContactId ?? '',
            )
          : 'This is the client desk thread: no project is open. A new requirement starts a new project.';

        processedMessages = this.injectBrowsingContextIntoLastUserMessage(
          processedMessages,
          clientContext,
          'recordPage',
        );
      } else if (isDefined(threadProjectId)) {
        const projectContext = [
          this.buildRecordPageContext(workspace, 'project', threadProjectId),
          await this.projectThreadContextService.buildProjectBrief(
            workspace.id,
            threadProjectId,
          ),
        ]
          .filter((part) => part.length > 0)
          .join('\n\n');

        processedMessages = this.injectBrowsingContextIntoLastUserMessage(
          processedMessages,
          projectContext,
          'recordPage',
        );
      } else if (isDefined(deskProjectId)) {
        // The desk thread is not tied to a job, so ad hoc work lands in Desk.
        // Say so, so the agent never asks the recruiter to choose a project.
        processedMessages = this.injectBrowsingContextIntoLastUserMessage(
          processedMessages,
          [
            'This is the desk thread: no job project is open.',
            `Ad hoc searches, profile lookups and imports that are not about a specific job belong to the workspace's Desk project (projectId: ${deskProjectId}).`,
            'That id is already passed to your tools, so do not ask which project to tag results to and do not list projects. Use another project only when the recruiter names one or the request is clearly about a specific job.',
            'A request to fill a role is about a specific job, not ad hoc work: check find_many_projects for a project that already covers the role, and create_one_project when none does, before the first search. Desk is only for lookups with no role behind them.',
          ].join('\n'),
          'recordPage',
        );
      }
    }

    processedMessages = injectMessageTimestamps(
      processedMessages,
      userContext.timezone,
    );

    const systemPrompt = isDefined(systemPromptOverride)
      ? systemPromptOverride
      : this.systemPromptBuilder.buildFullPrompt(
          toolCatalog,
          skillCatalog,
          preloadedToolNames,
          storedFiles,
          workspace.aiAdditionalInstructions ?? undefined,
          userContext,
          browsingContext?.type === 'whatsapp'
            ? isClientLane
              ? 'whatsapp-client'
              : 'whatsapp'
            : undefined,
        );

    const providerOptions = getCacheProviderOptions(registeredModel.sdkPackage);

    this.logger.log(
      `[AI_CHAT] promptReady systemPromptLength=${systemPrompt.length} ` +
        `preloadedToolNames=[${preloadedToolNames.join(', ')}] ` +
        `hasAdditionalInstructions=${isDefined(workspace.aiAdditionalInstructions)} ` +
        `providerOptions=${JSON.stringify(providerOptions)}`,
    );

    const sanitizedMessages = this.sanitizeMessagePartsForModel(
      processedMessages,
      new Set(Object.keys(activeTools)),
    );

    // Providers cannot fetch localhost / private signed SERVER_URL file paths
    const messagesForModel = await inlineFilePartsForModel(
      sanitizedMessages,
      async (filePart) =>
        this.fileService.getFileContentById({
          fileId: filePart.fileId,
          workspaceId: workspace.id,
          fileFolder: FileFolder.AgentChat,
        }),
    );

    const rawModelMessages = await convertToModelMessages(messagesForModel);

    this.logger.log(
      `[AI_CHAT] convertToModelMessages sanitizedCount=${messagesForModel.length} ` +
        `rawModelMessageCount=${rawModelMessages.length} ` +
        `roles=[${rawModelMessages.map((message) => message.role).join(', ')}]`,
    );

    // Earlier requests' reasoning, superseded or routing-only skill sections,
    // and schemas of tools never called are dropped once, here, so every step
    // of this request starts from the smaller history
    const compaction = compactHistoryForModel({
      messages: rawModelMessages,
      skillCatalog,
    });

    this.logger.log(
      `[AI_CHAT] historyCompaction reasoningPartsDropped=${compaction.stats.reasoningPartsDropped} ` +
        `skillSectionsDropped=${compaction.stats.skillSectionsDropped} ` +
        `toolSchemasDropped=${compaction.stats.toolSchemasDropped} ` +
        `chars=${compaction.stats.charsBefore}->${compaction.stats.charsAfter}`,
    );

    const pruningResult =
      this.messagePruningService.pruneIfOverContextWindowLimit(
        compaction.messages,
        modelConfig.contextWindowTokens,
        conversationSizeTokens,
      );

    this.logger.log(
      `[AI_CHAT] pruning wasPruned=${pruningResult.wasPruned} ` +
        `isStillOverLimit=${pruningResult.isStillOverLimit} ` +
        `messagesBefore=${rawModelMessages.length} ` +
        `messagesAfter=${pruningResult.messages.length} ` +
        `contextWindowTokens=${modelConfig.contextWindowTokens} ` +
        `conversationSizeTokens=${conversationSizeTokens} ` +
        `restoredSkills=${isDefined(pruningResult.restoredSkillsSection)}`,
    );

    if (pruningResult.isStillOverLimit) {
      throw new AiException(
        'This conversation is too long for the model to process. Please start a new thread.',
        AiExceptionCode.CONTEXT_WINDOW_EXCEEDED,
      );
    }

    if (pruningResult.wasPruned) {
      onCompaction?.();
    }

    const modelMessages = pruningResult.messages;

    // Until the sourcing loop owns the procedure, a long run must not lose the
    // skill text it loaded earlier
    const systemMessage: SystemModelMessage = {
      role: 'system',
      content: isDefined(pruningResult.restoredSkillsSection)
        ? `${systemPrompt}\n\n${pruningResult.restoredSkillsSection}`
        : systemPrompt,
      providerOptions,
    };

    let hasNoMoreAvailableCredits = false;
    const streamStartedAt = performance.now();
    let stepStartedAt = streamStartedAt;
    let ttftRecorded = false;
    let stepIndex = 0;
    // Tool definitions do not change during a turn, so they are sized once
    const toolDefinitionTokens = isTokenBreakdownLoggingEnabled()
      ? estimateToolDefinitionTokens(activeTools)
      : {};
    let lastInputBreakdown: InputTokenBreakdown | undefined;

    this.logger.log(
      `[AI_CHAT] streamText starting modelMessageCount=${modelMessages.length} ` +
        `maxSteps=${AGENT_CONFIG.MAX_STEPS}`,
    );

    const emitTurnUsageEvent = async (steps: StepResult<ToolSet>[]) => {
      this.logger.log(`[AI_CHAT] emitTurnUsageEvent stepCount=${steps.length}`);

      const usage = steps.reduce<LanguageModelUsage>(
        (acc, step) => ({
          inputTokens: (acc.inputTokens ?? 0) + (step.usage.inputTokens ?? 0),
          outputTokens:
            (acc.outputTokens ?? 0) + (step.usage.outputTokens ?? 0),
          totalTokens: (acc.totalTokens ?? 0) + (step.usage.totalTokens ?? 0),
          inputTokenDetails: {
            noCacheTokens:
              (acc.inputTokenDetails?.noCacheTokens ?? 0) +
              (step.usage.inputTokenDetails?.noCacheTokens ?? 0),
            cacheReadTokens:
              (acc.inputTokenDetails?.cacheReadTokens ?? 0) +
              (step.usage.inputTokenDetails?.cacheReadTokens ?? 0),
            cacheWriteTokens:
              (acc.inputTokenDetails?.cacheWriteTokens ?? 0) +
              (step.usage.inputTokenDetails?.cacheWriteTokens ?? 0),
          },
          outputTokenDetails: {
            textTokens:
              (acc.outputTokenDetails?.textTokens ?? 0) +
              (step.usage.outputTokenDetails?.textTokens ?? 0),
            reasoningTokens:
              (acc.outputTokenDetails?.reasoningTokens ?? 0) +
              (step.usage.outputTokenDetails?.reasoningTokens ?? 0),
          },
        }),
        {
          inputTokens: 0,
          outputTokens: 0,
          totalTokens: 0,
          inputTokenDetails: {
            noCacheTokens: 0,
            cacheReadTokens: 0,
            cacheWriteTokens: 0,
          },
          outputTokenDetails: { textTokens: 0, reasoningTokens: 0 },
        },
      );

      const cacheCreationTokens = extractCacheCreationTokensFromSteps(steps);
      const nativeWebSearchCalls = countNativeWebSearchCallsFromSteps(steps);
      const totalTokens =
        (usage.inputTokens ?? 0) +
        (usage.outputTokens ?? 0) +
        cacheCreationTokens;

      const costInDollars = this.aiBillingService.calculateCost(
        registeredModel.modelId,
        { usage, cacheCreationTokens },
      );
      const creditsUsedMicro = Math.round(
        convertDollarsToBillingCredits(costInDollars),
      );

      this.logger.log(
        `[AI_CHAT_TURN_USAGE] model=${registeredModel.modelId} ` +
          `steps=${steps.length} inputTokens=${usage.inputTokens ?? 0} ` +
          `outputTokens=${usage.outputTokens ?? 0} ` +
          `totalTokens=${usage.totalTokens ?? 0} ` +
          `noCacheTokens=${usage.inputTokenDetails?.noCacheTokens ?? 0} ` +
          `cacheReadTokens=${usage.inputTokenDetails?.cacheReadTokens ?? 0} ` +
          `cacheWriteTokens=${usage.inputTokenDetails?.cacheWriteTokens ?? 0} ` +
          `cacheCreationTokens=${cacheCreationTokens} ` +
          `textTokens=${usage.outputTokenDetails?.textTokens ?? 0} ` +
          `reasoningTokens=${usage.outputTokenDetails?.reasoningTokens ?? 0} ` +
          `billedTotalTokens=${totalTokens} costInDollars=${costInDollars} ` +
          `creditsUsedMicro=${creditsUsedMicro} ` +
          `nativeWebSearchCalls=${nativeWebSearchCalls} ` +
          `turnLatencyMs=${Math.round(performance.now() - streamStartedAt)}`,
      );

      await this.aiBillingService.emitAiTokenUsageEvent(
        workspace.id,
        creditsUsedMicro,
        totalTokens,
        registeredModel.modelId,
        UsageOperationType.AI_CHAT_TOKEN,
        threadId ?? null,
        userWorkspaceId,
        {
          source: 'ask-ai',
          ...(isDefined(turnId) ? { turnId } : {}),
          ...(isDefined(streamId) ? { streamId } : {}),
          inputTokens: usage.inputTokens ?? 0,
          outputTokens: usage.outputTokens ?? 0,
          cacheReadTokens: usage.inputTokenDetails?.cacheReadTokens ?? 0,
          cacheWriteTokens: usage.inputTokenDetails?.cacheWriteTokens ?? 0,
          cacheCreationTokens,
          reasoningTokens: usage.outputTokenDetails?.reasoningTokens ?? 0,
        },
      );

      // billNativeWebSearchUsage short-circuits when count <= 0, so calling
      // unconditionally is safe regardless of whether native search fired.
      void this.aiBillingService.billNativeWebSearchUsage(
        nativeWebSearchCalls,
        workspace.id,
        registeredModel.modelId,
        userWorkspaceId,
      );

      const modelAttr = { model: registeredModel.modelId };

      this.metricsService.incrementCounterBy({
        key: MetricsKeys.AiChatInputTokens,
        amount: usage.inputTokens ?? 0,
        attributes: modelAttr,
      });
      this.metricsService.incrementCounterBy({
        key: MetricsKeys.AiChatOutputTokens,
        amount: usage.outputTokens ?? 0,
        attributes: modelAttr,
      });
      this.metricsService.incrementCounterBy({
        key: MetricsKeys.AiChatCacheReadTokens,
        amount: usage.inputTokenDetails?.cacheReadTokens ?? 0,
        attributes: modelAttr,
      });
      this.metricsService.incrementCounterBy({
        key: MetricsKeys.AiChatCacheWriteTokens,
        amount: cacheCreationTokens,
        attributes: modelAttr,
      });
      this.metricsService.recordHistogram({
        key: MetricsKeys.AiChatTurnLatencyMs,
        value: performance.now() - streamStartedAt,
        unit: 'ms',
        attributes: modelAttr,
        bucketBoundaries: AI_LATENCY_MS_BUCKET_BOUNDARIES,
      });
    };

    const stream = streamText({
      model: registeredModel.model,
      messages: [systemMessage, ...modelMessages],
      tools: activeTools,
      abortSignal,
      maxOutputTokens: modelConfig.maxOutputTokens,
      stopWhen: (step) => {
        const hitMaxSteps = stepCountIs(AGENT_CONFIG.MAX_STEPS)(step);
        // Any pausing tool suspends the turn: the conversation resumes only
        // once something answers the call
        const pausedOnToolCall = [...PAUSING_TOOL_NAMES].some(
          (toolName) => hasToolCall(toolName)(step) === true,
        );
        const shouldStop =
          hitMaxSteps || pausedOnToolCall || hasNoMoreAvailableCredits;

        if (shouldStop) {
          this.logger.log(
            `[AI_CHAT] stopWhen hitMaxSteps=${hitMaxSteps} ` +
              `pausedOnToolCall=${pausedOnToolCall} ` +
              `hasNoMoreAvailableCredits=${hasNoMoreAvailableCredits}`,
          );
        }

        return shouldStop;
      },
      experimental_telemetry: {
        ...AI_TELEMETRY_CONFIG,
        functionId: 'ai-chat-stream',
        metadata: {
          streamId: streamId ?? '',
          turnId: turnId ?? '',
          threadId: threadId ?? '',
          workspaceId: workspace.id,
        },
      },
      providerOptions: getCallLevelProviderOptions({
        sdkPackage: registeredModel.sdkPackage,
        providerOptions:
          this.aiModelConfigService.getReasoningProviderOptions(
            registeredModel,
          ),
        promptCacheKey: threadId,
      }),
      prepareStep: ({ messages: stepMessages }) => {
        stepStartedAt = performance.now();
        const nextStepIndex = stepIndex + 1;

        if (isTokenBreakdownLoggingEnabled()) {
          lastInputBreakdown = buildInputTokenBreakdown({
            messages: stepMessages,
            toolDefinitionTokens,
          });
        }

        this.logger.log(
          `[AI_CHAT] prepareStep #${nextStepIndex} ` +
            `stepMessageCount=${stepMessages.length} ` +
            `roles=[${stepMessages.map((message) => message.role).join(', ')}]\n` +
            `$$#### stepMessages\n\n${formatMessagesForLog(stepMessages)}`,
        );

        return {
          messages: injectCacheBreakpoint(
            stepMessages,
            registeredModel.sdkPackage,
          ),
        };
      },
      onChunk: ({ chunk }) => {
        if (
          !ttftRecorded &&
          (chunk.type === 'text-delta' || chunk.type === 'tool-call')
        ) {
          ttftRecorded = true;
          const ttftMs = Math.round(performance.now() - streamStartedAt);

          this.logger.log(
            `[AI_CHAT] ttftMs=${ttftMs} firstChunkType=${chunk.type}`,
          );

          this.metricsService.recordHistogram({
            key: MetricsKeys.AiChatTtftMs,
            value: performance.now() - streamStartedAt,
            unit: 'ms',
            attributes: { model: registeredModel.modelId },
            bucketBoundaries: AI_LATENCY_MS_BUCKET_BOUNDARIES,
          });
        }
      },
      experimental_onToolCallFinish: (event) => {
        this.logger.log(
          `[AI_CHAT] toolCallFinish tool=${event.toolCall.toolName} ` +
            `toolCallId=${event.toolCall.toolCallId} ` +
            `durationMs=${event.durationMs}`,
        );

        this.metricsService.recordHistogram({
          key: MetricsKeys.AiChatToolExecutionDurationMs,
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
        const currentStepIndex = ++stepIndex;

        if (isTokenBreakdownLoggingEnabled() && isDefined(lastInputBreakdown)) {
          this.logger.log(
            formatInputTokenBreakdown({
              breakdown: lastInputBreakdown,
              stepNumber: currentStepIndex,
              reportedInputTokens: step.usage.inputTokens,
              cacheReadTokens: step.usage.inputTokenDetails?.cacheReadTokens,
              contextWindowTokens: modelConfig.contextWindowTokens,
            }),
          );
        }
        const stepLatencyMs = Math.round(performance.now() - stepStartedAt);
        const toolNames = step.toolCalls.map((toolCall) => toolCall.toolName);
        this.logger.log(
          `[AI_CHAT_STEP] #${currentStepIndex} output\n\n${formatContentPartsForLog(step.content)}`,
        );
        const cacheCreationTokens = extractCacheCreationTokens(
          step.providerMetadata,
        );

        this.metricsService.recordHistogram({
          key: MetricsKeys.AiChatStepLatencyMs,
          value: performance.now() - stepStartedAt,
          unit: 'ms',
          attributes: { model: registeredModel.modelId },
          bucketBoundaries: AI_LATENCY_MS_BUCKET_BOUNDARIES,
        });

        this.logger.log(
          `[AI_CHAT_STEP] #${currentStepIndex} finishReason=${step.finishReason} ` +
            `latencyMs=${stepLatencyMs} toolNames=[${toolNames.join(', ')}] ` +
            `toolCallIds=[${step.toolCalls.map((toolCall) => toolCall.toolCallId).join(', ')}] ` +
            `contentPartTypes=[${step.content.map((part) => part.type).join(', ')}]`,
        );

        this.logger.log(
          `[AI_CHAT_TOKENS] step #${currentStepIndex} — ` +
            `outputTokens=${step.usage.outputTokens ?? 0}, ` +
            `reasoningTokens=${step.usage.outputTokenDetails?.reasoningTokens ?? 0}, ` +
            `textTokens=${step.usage.outputTokenDetails?.textTokens ?? 0}, ` +
            `inputTokens(fullContext)=${step.usage.inputTokens ?? 0}, ` +
            `noCacheTokens=${step.usage.inputTokenDetails?.noCacheTokens ?? 0}, ` +
            `cacheReadTokens=${step.usage.inputTokenDetails?.cacheReadTokens ?? 0}, ` +
            `cacheWriteTokens=${step.usage.inputTokenDetails?.cacheWriteTokens ?? 0}, ` +
            `cacheCreationTokens=${cacheCreationTokens}, ` +
            `totalTokens=${step.usage.totalTokens ?? 0}`,
        );

        const { hasNoMoreAvailableCredits: stepHasNoMoreAvailableCredits } =
          await this.aiBillingService.decrementAndCheckAvailableCredits(
            registeredModel.modelId,
            {
              usage: step.usage,
              cacheCreationTokens,
            },
            workspace.id,
          );

        if (stepHasNoMoreAvailableCredits) {
          hasNoMoreAvailableCredits = true;
          this.logger.warn(
            `[AI_CHAT] step #${currentStepIndex} no more available credits`,
          );
        }

        for (const part of step.content) {
          if (part.type !== 'tool-result' && part.type !== 'tool-error') {
            continue;
          }

          const succeeded =
            part.type === 'tool-result' && isToolOutputSuccessful(part.output);

          const outputTokens = estimateToolOutputTokens(
            part.type === 'tool-result' ? part.output : part.error,
          );

          const resolvedName = resolveToolName(part);

          this.logger.log(
            `[AI_CHAT] toolResult step=#${currentStepIndex} ` +
              `tool=${resolvedName} type=${part.type} succeeded=${succeeded} ` +
              `outputTokens≈${outputTokens}`,
          );

          const executionAttributes = {
            model: registeredModel.modelId,
            tool: getToolMetricName(resolvedName),
          };

          this.metricsService.incrementCounterBy({
            key: succeeded
              ? MetricsKeys.AiChatToolExecutionSucceeded
              : MetricsKeys.AiChatToolExecutionFailed,
            amount: 1,
            attributes: executionAttributes,
          });

          this.metricsService.recordHistogram({
            key: MetricsKeys.AiChatToolOutputTokens,
            value: outputTokens,
            unit: 'token',
            attributes: executionAttributes,
            bucketBoundaries: TOOL_OUTPUT_TOKENS_BUCKET_BOUNDARIES,
          });
        }
      },
      onAbort: async ({ steps }) => {
        this.logger.warn(
          `[AI_CHAT] stream aborted after ${steps.length} steps`,
        );
        await emitTurnUsageEvent(steps);
      },
      experimental_repairToolCall: async ({
        toolCall,
        tools: toolsForRepair,
        inputSchema,
        error,
      }) => {
        this.logger.warn(
          `[AI_CHAT] repairToolCall tool=${toolCall.toolName} ` +
            `toolCallId=${toolCall.toolCallId} error=${error.message}`,
        );

        return repairToolCall({
          toolCall,
          tools: toolsForRepair,
          inputSchema,
          error,
          model: registeredModel.model,
          billingContext: {
            aiBillingService: this.aiBillingService,
            modelId: registeredModel.modelId,
            workspaceId: workspace.id,
            userWorkspaceId,
            operationType: UsageOperationType.AI_CHAT_TOKEN,
          },
        });
      },
    });

    Promise.all([stream.usage, stream.steps])
      .then(async ([, steps]) => {
        this.logger.log(`[AI_CHAT] stream completed steps=${steps.length}`);
        await emitTurnUsageEvent(steps);
      })
      .catch((error) => {
        if (error?.name === 'AbortError') {
          this.logger.warn('[AI_CHAT] stream promise aborted');
          return;
        }
        this.logger.error(
          `[AI_CHAT] stream promise failed: ${error?.message ?? error}`,
        );
        this.exceptionHandlerService.captureExceptions([error]);
      });

    return {
      stream,
      modelConfig,
      hasNoMoreAvailableCredits: () => hasNoMoreAvailableCredits,
    };
  }

  private sanitizeMessagePartsForModel(
    messages: ExtendedUIMessage[],
    directlyCallableToolNames: Set<string>,
  ): ExtendedUIMessage[] {
    return messages.map((message) => ({
      ...message,
      parts: guideUncallableToolCallsToMetaTool(
        finalizeDanglingToolParts(message.parts),
        directlyCallableToolNames,
      ),
    }));
  }

  // A project thread in the app is about its project wherever the user is
  // browsing. Its first message may be a handover from a desk chat.
  private async buildWebProjectThreadContext(
    workspace: WorkspaceEntity,
    projectId: string,
    includeProjectBrief: boolean,
  ): Promise<string> {
    const projectBrief = includeProjectBrief
      ? [
          this.buildRecordPageContext(workspace, 'project', projectId),
          await this.projectThreadContextService.buildProjectBrief(
            workspace.id,
            projectId,
          ),
        ]
      : [];

    return [
      ...projectBrief,
      `A message starting "${PROJECT_HANDOVER_MESSAGE_PREFIX}" is the user's request handed over from a desk chat: run the next step it names.`,
    ]
      .filter((part) => part.length > 0)
      .join('\n\n');
  }

  private injectBrowsingContextIntoLastUserMessage(
    messages: ExtendedUIMessage[],
    contextString: string,
    browsingContextType: BrowsingContextType['type'],
  ): ExtendedUIMessage[] {
    const lastUserIndex = messages
      .map((message) => message.role)
      .lastIndexOf('user');

    if (lastUserIndex === -1) {
      return messages;
    }

    const lastUserMessage = messages[lastUserIndex];
    // const note =
    //   browsingContextType === 'outreachCommand'
    //     ? 'When the user asks to find/fetch/add/build target companies or people for this campaign, follow the rules below and the search skill write contract: pass projectId on every Find search so results write the ephemeral Companies or People tab. A project is required: never run a Find without one. Never create CRM Candidates until the user confirms Add to CRM / Enroll. Do not stop at a chat-only list. When the companies are named, including a set you confirmed with the user, find people with find_people_by_company (sourcing section people-by-company), not a people search. If projectId is missing or none, ask_question which project — never guess from a similar name.'
    //     : browsingContextType === 'orgChart'
    //       ? 'When the user asks to find, show, or highlight people or teams on this org chart, load org-structure-insights and call highlight_org_chart for this companyId. Only use this context if the user asks about the current chart.'
    //       : 'Only use this if the user explicitly asks about the current page, record, or view. Do not call any tools based on this context.';

    const note =
      browsingContextType === 'outreachCommand'
        ? ''
        : browsingContextType === 'orgChart'
          ? ''
          : '';

    const browsingContextPart = {
      type: 'text' as const,
      // text: `<browsing_context note="${note}">\n${contextString}\n</browsing_context>`,
      text: `${contextString}`,
    };

    return [
      ...messages.slice(0, lastUserIndex),
      {
        ...lastUserMessage,
        parts: [...lastUserMessage.parts, browsingContextPart],
      },
      ...messages.slice(lastUserIndex + 1),
    ];
  }

  private buildContextFromBrowsingContext(
    workspace: WorkspaceEntity,
    browsingContext: BrowsingContextType,
    // The user's latest words, so the campaign page sends the outreach rules
    // only when they ask to act on the rows
    lastUserText = '',
  ): string {
    if (browsingContext.type === 'recordPage') {
      return this.buildRecordPageContext(
        workspace,
        browsingContext.objectNameSingular,
        browsingContext.recordId,
        browsingContext.pageLayoutId,
        browsingContext.activeTabId,
      );
    }

    if (browsingContext.type === 'listView') {
      return this.buildListViewContext(browsingContext);
    }

    if (browsingContext.type === 'outreachCommand') {
      return this.buildOutreachCommandContext(
        workspace,
        browsingContext,
        lastUserText,
      );
    }

    if (browsingContext.type === 'orgChart') {
      return this.buildOrgChartContext(browsingContext);
    }

    return '';
  }

  private buildOrgChartContext(
    browsingContext: Extract<BrowsingContextType, { type: 'orgChart' }>,
  ): string {
    return [
      'The user is viewing an org chart.',
      `companyId: ${browsingContext.companyId ?? 'none'}`,
      `companyName: ${browsingContext.companyName ?? 'none'}`,
      `country: ${browsingContext.country ?? 'none'}`,
      `functionRoot: ${browsingContext.functionRoot ?? 'none'}`,
      `titleQuery: ${browsingContext.titleQuery ?? 'none'}`,
      `searchTerm: ${browsingContext.searchTerm ?? 'none'}`,
      'When they ask to find, show, highlight, or map people or teams on this chart:',
      '1. load_skills(["org-structure-insights"])',
      '2. Resolve 1–3 search words that match node headlines, names, or titles',
      '3. learn_tools({toolNames:["highlight_org_chart"]}) then execute_tool with a JSON-object arguments field',
      '4. Call highlight_org_chart({ searchTerms: [...] }) before ending the turn — do not tell them to type in the search box',
      'Do not navigate to a different company unless they name one.',
    ].join('\n');
  }

  private buildOutreachCommandContext(
    workspace: WorkspaceEntity,
    browsingContext: Extract<BrowsingContextType, { type: 'outreachCommand' }>,
    lastUserText: string,
  ): string {
    const includeOutreachActions = shouldIncludeOutreachActionRules({
      lastUserText,
      selectedPersonIds: browsingContext.selectedPersonIds,
      selectedCandidateIds: browsingContext.selectedCandidateIds,
    });
    // Profile facts that are unset say nothing; leave them out
    const knownFacts = (
      [
        ['icp', browsingContext.icpName],
        ['icpSpec', browsingContext.icpSpecSummary],
        ['workspace companyName', workspace.companyName],
        ['workspace companyDomain', workspace.companyDomain],
        ['workspace industry', workspace.industry],
        ['workspace summary', workspace.summary],
        ['workspace employeeRange', workspace.employeeRange],
        ['workspace hq', workspace.hq],
        ['workspace icpSpec', workspace.icpSpec],
      ] as Array<[string, unknown]>
    )
      .filter(([, value]) => isDefined(value) && value !== '')
      .map(
        ([label, value]) =>
          `${label}: ${typeof value === 'string' ? value : JSON.stringify(value)}`,
      );

    return [
      'The user is on campaign home (Find companies / people / outreach).',
      `projectId: ${browsingContext.projectId ?? 'none'}`,
      `projectName: ${browsingContext.projectName ?? 'none'}`,
      `phase: ${browsingContext.phase ?? 'live'}`,
      `activeTab: ${browsingContext.activeTab ?? 'people'} (the table the user is looking at; AI filter / enrich columns and table filters use this tab: people unless it says companies)`,
      ...(isDefined(browsingContext.selectedCompanyId)
        ? [`selectedCompanyId: ${browsingContext.selectedCompanyId}`]
        : []),
      ...(isDefined(browsingContext.selectedPersonId)
        ? [`selectedPersonId: ${browsingContext.selectedPersonId}`]
        : []),
      ...knownFacts,
      ...(includeOutreachActions
        ? [
            `outreachWorkflowId: ${browsingContext.outreachWorkflowId ?? 'none'}`,
            `sendMode: ${browsingContext.outreachSendMode}`,
            `selectedPersonIds: ${JSON.stringify(browsingContext.selectedPersonIds ?? [])}`,
            `selectedCandidateIds: ${JSON.stringify(browsingContext.selectedCandidateIds ?? [])}`,
            `channels: LinkedIn=${browsingContext.linkedinConnected} Gmail=${browsingContext.gmailConnected} WhatsApp=${browsingContext.whatsappConnected}`,
            ...buildSeededOutreachWorkflowInventoryLines(
              browsingContext.outreachWorkflowId,
            ),
          ]
        : []),
      ...(isDefined(browsingContext.projectId)
        ? []
        : [
            'projectId is missing (none). Before any paid fetch or tab write: learn_tools find_many_projects + ask_question, list projects, then MUST ask_question "Which project should these results be tagged to?" with one option per project. A similar name is not enough — stop until the user answers. Use that id as projectId for the rest of the turn.',
          ]),
      ...CAMPAIGN_FIND_RULES,
      ...(includeOutreachActions
        ? OUTREACH_ACTION_RULES
        : [
            // 'Saving to the CRM, starting outreach and enrollment have their own rules: they are sent when the user asks for one of those.',
            '',
          ]),
    ].join('\n');
  }

  private buildRecordPageContext(
    workspace: WorkspaceEntity,
    objectNameSingular: string,
    recordId: string,
    pageLayoutId?: string,
    activeTabId?: string | null,
  ): string {
    const resourceUrl = this.workspaceDomainsService.buildWorkspaceURL({
      workspace,
      pathname: getAppPath(AppPath.RecordShowPage, {
        objectNameSingular,
        objectRecordId: recordId,
      }),
    });

    let context = `The user is viewing a ${objectNameSingular} record (ID: ${recordId}, URL: ${resourceUrl}). Use tools to fetch record details if needed.`;

    if (isDefined(pageLayoutId)) {
      context += `\nPage layout ID: ${pageLayoutId}.`;
    }

    if (isDefined(activeTabId)) {
      context += `\nActive tab ID: ${activeTabId}.`;
    }

    return context;
  }

  private buildListViewContext(browsingContext: {
    type: 'listView';
    objectNameSingular: string;
    viewId: string;
    viewName: string;
    filterDescriptions: string[];
  }): string {
    const { objectNameSingular, viewId, viewName, filterDescriptions } =
      browsingContext;

    let context = `The user is viewing a list of ${objectNameSingular} records in a view called "${viewName}" (viewId: ${viewId}).`;

    if (filterDescriptions.length > 0) {
      context += `\nFilters applied: ${filterDescriptions.join(', ')}`;
    }

    context += `\nUse get_view_query_parameters tool with this viewId to get the exact filter/sort parameters for querying records.`;

    return context;
  }

  private async storeExtractedFiles(
    files: ExtractedFile[],
    _workspaceId: string,
  ): Promise<Array<{ filename: string; fileId: string }>> {
    return files.map((file) => ({
      filename: file.filename,
      fileId: file.fileId,
    }));
  }
}
