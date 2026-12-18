import { type ProviderOptions } from '@ai-sdk/provider-utils';
import { generateText, stepCountIs, type StepResult, type ToolSet } from 'ai';
import { isDefined } from 'twenty-shared/utils';
import { z } from 'zod';

import { UsageOperationType } from 'src/engine/core-modules/usage/enums/usage-operation-type.enum';
import { SOURCING_TOOL_NAMES } from 'src/engine/core-modules/tool-provider/constants/sourcing-tool-names.const';
import { type ToolRegistryService } from 'src/engine/core-modules/tool-provider/services/tool-registry.service';
import { buildCoreToolSet } from 'src/engine/core-modules/tool-provider/tools/build-core-tool-set.util';
import { type ToolContext } from 'src/engine/core-modules/tool-provider/types/tool-context.type';
import { type ToolOutput } from 'src/engine/core-modules/tool/types/tool-output.type';
import { AGENT_CONFIG } from 'src/engine/metadata-modules/ai/ai-agent/constants/agent-config.const';
import { repairToolCall } from 'src/engine/metadata-modules/ai/ai-agent/utils/repair-tool-call.util';
import { AiBillingService } from 'src/engine/metadata-modules/ai/ai-billing/services/ai-billing.service';
import { convertDollarsToBillingCredits } from 'src/engine/metadata-modules/ai/ai-billing/utils/convert-dollars-to-billing-credits.util';
import { countNativeWebSearchCallsFromSteps } from 'src/engine/metadata-modules/ai/ai-billing/utils/count-native-web-search-calls-from-steps.util';
import { extractCacheCreationTokensFromSteps } from 'src/engine/metadata-modules/ai/ai-billing/utils/extract-cache-creation-tokens.util';
import { AI_TELEMETRY_CONFIG } from 'src/engine/metadata-modules/ai/ai-models/constants/ai-telemetry.const';
import { type RegisteredAiModel } from 'src/engine/metadata-modules/ai/ai-models/services/ai-model-registry.service';
import { type NativeToolBinder } from 'src/engine/metadata-modules/ai/ai-models/services/native-tool-binder.interface';
import { type ModelId } from 'src/engine/metadata-modules/ai/ai-models/types/model-id.type';
import { getNativeModelCapabilities } from 'src/engine/metadata-modules/ai/ai-models/utils/get-native-model-capabilities.util';
import { type SkillService } from 'src/engine/metadata-modules/skill/skill.service';
import { selectSkillSections } from 'src/engine/workspace-manager/twenty-standard-application/utils/skill-metadata/select-skill-sections.util';
import { resolveSkillSections } from 'src/engine/workspace-manager/twenty-standard-application/utils/skill-metadata/skill-library';

export const RUN_SUBAGENT_TOOL_NAME = 'run_subagent';

// The main agent cannot load the sourcing skills or call the sourcing tools
// itself, so a subagent starts with them: the sourcing skill (its default
// sections) and the search, fetch, scoring and tab-read tools.
export const SUBAGENT_DEFAULT_SKILL_NAMES: readonly string[] = ['sourcing'];

// Sourcing tools switched off for the subagent for now. They stay in
// SOURCING_TOOL_NAMES so the main agent still cannot call them directly.
const SUBAGENT_DISABLED_TOOL_NAMES: ReadonlySet<string> = new Set([
  'find_candidate_in_arxena_internal',
  'search_people_index',
  'search_wikidata_companies',
  'search_apollo_people',
  'search_apollo_companies',
  'search_bright_data_business',
]);

export const SUBAGENT_DEFAULT_TOOL_NAMES: readonly string[] = [
  ...SOURCING_TOOL_NAMES.filter(
    (toolName) => !SUBAGENT_DISABLED_TOOL_NAMES.has(toolName),
  ),
  // Naukri (hiring/resdex) and LinkedIn job posting run through the sandboxed
  // desktop browser.
  'computer',
];

// A delegated answer is a summary the parent re-reads in its own context, so a
// runaway transcript is clipped rather than replayed whole. Upgrade path: spill
// the full answer to a file and return a handle, as other wide tools do.
const SUBAGENT_MAX_RESULT_CHARS = 20_000;

const runSubagentInputSchema = z.object({
  name: z
    .string()
    .describe(
      'Short name for this subagent, shown to the user (e.g. "people-sourcer").',
    ),
  task: z
    .string()
    .describe(
      'Self-contained instructions for the subagent. It cannot see this conversation and cannot ask the user questions, so include every fact and constraint it needs.',
    ),
  systemPrompt: z
    .string()
    .optional()
    .describe('Extra persona or rules layered on the subagent system prompt.'),
  skillNames: z
    .array(z.string())
    .optional()
    .describe(
      'Skills whose instructions the subagent starts with. Defaults to ["sourcing"]; add sections with skillSections.',
    ),
  skillSections: z
    .array(z.string())
    .optional()
    .describe(
      'Sections of the sourcing skill to load (companies, people, industry-search, requirements, scoring, rubrics, query-planning). Omit for the default sections.',
    ),
  toolNames: z
    .array(z.string())
    .optional()
    .describe(
      'Extra registry tool names to grant on top of the sourcing tools the subagent already has. The subagent can still discover others with learn_tools.',
    ),
  modelId: z
    .string()
    .optional()
    .describe('Omit to run the subagent on the model this turn already uses.'),
  maxSteps: z.number().int().min(1).max(100).optional(),
});

export type RunSubagentInput = z.infer<typeof runSubagentInputSchema>;

type RunSubagentResult = {
  name: string;
  text: string;
  modelId: string;
  steps: number;
  toolNamesCalled: string[];
  outOfCredits: boolean;
};

type CreateRunSubagentToolArgs = {
  toolRegistry: ToolRegistryService;
  toolContext: ToolContext;
  skillService: Pick<
    SkillService,
    'findFlatSkillsByNames' | 'findAllFlatSkills'
  >;
  aiBillingService: AiBillingService;
  nativeToolBinder: NativeToolBinder;
  resolveModel: (modelId?: string) => Promise<RegisteredAiModel>;
  getProviderOptions: (model: RegisteredAiModel) => ProviderOptions | undefined;
  excludeTools?: Set<string>;
};

// A subagent is a tool whose body runs a second tool loop. It is not a registry
// tool, so the child can never call run_subagent itself: no recursion guard.
export const createRunSubagentTool = ({
  toolRegistry,
  toolContext,
  skillService,
  aiBillingService,
  nativeToolBinder,
  resolveModel,
  getProviderOptions,
  excludeTools,
}: CreateRunSubagentToolArgs) => ({
  description:
    'Delegate a self-contained job to a focused subagent that runs its own tool loop and returns only its final answer. Use it to keep long or narrow work (multi-step sourcing, bulk data work, focused research) out of this conversation, and to run independent jobs side by side. The subagent cannot ask the user questions, so put every needed fact in `task`; ask the user first if anything is unclear. A subagent starts with the sourcing skill and the sourcing tools; pass `skillSections` to narrow the skill and `toolNames` for anything else it needs.',
  inputSchema: runSubagentInputSchema,
  execute: async (
    parameters: RunSubagentInput,
    callOptions?: { toolCallId?: string; abortSignal?: AbortSignal },
  ): Promise<ToolOutput<RunSubagentResult>> => {
    const { workspaceId, userWorkspaceId, threadId, turnId } = toolContext;
    const {
      name,
      task,
      systemPrompt,
      skillNames,
      skillSections,
      toolNames,
      maxSteps,
    } = parameters;
    const progressId =
      callOptions?.toolCallId ?? `${RUN_SUBAGENT_TOOL_NAME}-${name}`;

    const reportProgress = (
      state: 'running' | 'completed' | 'error',
      message: string,
    ) => {
      toolContext.onToolProgress?.({
        progressId,
        // The UI nests progress under the tool call it came from
        toolName: RUN_SUBAGENT_TOOL_NAME,
        state,
        message,
      });
    };

    try {
      const model = await resolveModel(parameters.modelId);
      const requestedSkillNames = isDefined(skillNames)
        ? skillNames
        : [...SUBAGENT_DEFAULT_SKILL_NAMES];
      const skills = await skillService.findFlatSkillsByNames(
        requestedSkillNames,
        workspaceId,
      );
      const skillsWithSections = skills.map((skill) => ({
        skill,
        content: selectSkillSections(
          skill.content,
          resolveSkillSections(skill.name, skillSections),
        ).content,
      }));

      const subagentSystemPrompt = [
        `You are "${name}", a subagent delegated one task by another agent.`,
        'Work only on that task. You cannot talk to the user and you cannot hand off to another agent, so finish the job and reply with the result.',
        'Reply with the outcome and the facts that matter, not a transcript of your steps.',
        isDefined(systemPrompt) ? systemPrompt : '',
        ...skillsWithSections.map(
          ({ skill, content }) => `## ${skill.label}\n\n${content}`,
        ),
      ]
        .filter((part) => part !== '')
        .join('\n\n');

      const grantedToolNames = [
        ...new Set([...SUBAGENT_DEFAULT_TOOL_NAMES, ...(toolNames ?? [])]),
      ];

      const nativeCapabilities = getNativeModelCapabilities(model.sdkPackage);
      const nativeTools = nativeToolBinder.bind(model, {
        webSearch: nativeCapabilities?.webSearch === true,
      });

      const tools: ToolSet = {
        ...buildCoreToolSet({
          toolRegistry,
          toolContext,
          skillService,
          workspaceId,
          excludeTools: new Set([
            ...(excludeTools ?? []),
            ...SUBAGENT_DISABLED_TOOL_NAMES,
          ]),
          outputOptions: { compactOutput: true, spillLargeOutput: true },
        }),
        ...(await toolRegistry.getToolsByName(grantedToolNames, toolContext, {
          compactOutput: true,
          spillLargeOutput: true,
        })),
        ...nativeTools,
      };

      let hasNoMoreAvailableCredits = false;

      reportProgress('running', `${name} started`);

      const response = await generateText({
        model: model.model,
        system: subagentSystemPrompt,
        prompt: task,
        tools,
        abortSignal: callOptions?.abortSignal,
        stopWhen: (step) =>
          stepCountIs(maxSteps ?? AGENT_CONFIG.SUBAGENT_MAX_STEPS)(step) ||
          hasNoMoreAvailableCredits,
        timeout: {
          totalMs: AGENT_CONFIG.SUBAGENT_TOOL_LOOP_TIMEOUT_MS,
          stepMs: AGENT_CONFIG.LLM_STEP_TIMEOUT_MS,
        },
        providerOptions: getProviderOptions(model),
        experimental_telemetry: {
          ...AI_TELEMETRY_CONFIG,
          functionId: 'ai-chat-subagent',
          metadata: {
            workspaceId,
            subagentName: name,
            threadId: threadId ?? '',
            turnId: turnId ?? '',
          },
        },
        experimental_onToolCallFinish: (event) => {
          reportProgress(
            'running',
            `${name}: ${event.toolCall.toolName} (${event.durationMs}ms)`,
          );
        },
        onStepFinish: async (step) => {
          const cacheCreationTokens = extractCacheCreationTokensFromSteps([
            step,
          ]);

          const { hasNoMoreAvailableCredits: stepHasNoMoreAvailableCredits } =
            await aiBillingService.decrementAndCheckAvailableCredits(
              model.modelId as ModelId,
              { usage: step.usage, cacheCreationTokens },
              workspaceId,
            );

          if (stepHasNoMoreAvailableCredits) {
            hasNoMoreAvailableCredits = true;
          }
        },
        experimental_repairToolCall: async ({
          toolCall,
          tools: toolsForRepair,
          inputSchema,
          error,
        }) =>
          repairToolCall({
            toolCall,
            tools: toolsForRepair,
            inputSchema,
            error,
            model: model.model,
          }),
      });

      const steps: StepResult<ToolSet>[] = response.steps;
      const cacheCreationTokens = extractCacheCreationTokensFromSteps(steps);
      const nativeWebSearchCalls = countNativeWebSearchCallsFromSteps(steps);
      const totalTokens =
        (response.usage.inputTokens ?? 0) +
        (response.usage.outputTokens ?? 0) +
        cacheCreationTokens;
      const costInDollars = aiBillingService.calculateCost(
        model.modelId as ModelId,
        { usage: response.usage, cacheCreationTokens },
      );

      await aiBillingService.emitAiTokenUsageEvent(
        workspaceId,
        Math.round(convertDollarsToBillingCredits(costInDollars)),
        totalTokens,
        model.modelId as ModelId,
        UsageOperationType.AI_CHAT_TOKEN,
        null,
        userWorkspaceId,
        {
          source: 'ask-ai-subagent',
          subagentName: name,
          ...(isDefined(threadId) ? { threadId } : {}),
          ...(isDefined(turnId) ? { turnId } : {}),
        },
      );

      void aiBillingService.billNativeWebSearchUsage(
        nativeWebSearchCalls,
        workspaceId,
        model.modelId as ModelId,
        userWorkspaceId,
      );

      const toolNamesCalled = [
        ...new Set(
          steps.flatMap((step) => step.toolCalls.map((call) => call.toolName)),
        ),
      ];

      const isTruncated = response.text.length > SUBAGENT_MAX_RESULT_CHARS;
      const text = isTruncated
        ? `${response.text.slice(0, SUBAGENT_MAX_RESULT_CHARS)}\n\n[truncated: subagent answer exceeded ${SUBAGENT_MAX_RESULT_CHARS} characters]`
        : response.text;

      reportProgress('completed', `${name} finished`);

      return {
        success: true,
        message: `Subagent "${name}" finished after ${steps.length} step${steps.length === 1 ? '' : 's'}.`,
        result: {
          name,
          text,
          modelId: model.modelId,
          steps: steps.length,
          toolNamesCalled,
          outOfCredits: hasNoMoreAvailableCredits,
        },
        ...(isTruncated
          ? {
              warnings: [
                'The subagent answer was truncated; ask it to summarise if a detail is missing.',
              ],
            }
          : {}),
      };
    } catch (error) {
      const errorMessage =
        error instanceof Error ? error.message : String(error);
      const isTimeout = /abort|timeout/i.test(errorMessage);

      reportProgress('error', `${name} failed`);

      return {
        success: false,
        message: `Subagent "${name}" failed`,
        error: errorMessage,
        ...(isTimeout
          ? {
              warnings: [
                'The subagent ran out of time before it answered. Its searches already wrote rows to the project tab, so read the tab with read_project_people before re-running anything, and re-delegate only the rows still missing.',
              ],
            }
          : {}),
      };
    }
  },
});
