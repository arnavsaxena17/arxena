import { Logger } from '@nestjs/common';
import { type ProviderOptions } from '@ai-sdk/provider-utils';
import {
  generateText,
  stepCountIs,
  type ModelMessage,
  type StepResult,
  type ToolSet,
} from 'ai';
import { isDefined } from 'twenty-shared/utils';
import { v4 } from 'uuid';
import { z } from 'zod';

import { SOURCING_TOOL_NAMES } from 'src/engine/core-modules/tool-provider/constants/sourcing-tool-names.const';
import { type ToolRegistryService } from 'src/engine/core-modules/tool-provider/services/tool-registry.service';
import { buildCoreToolSet } from 'src/engine/core-modules/tool-provider/tools/build-core-tool-set.util';
import { EXECUTE_TOOL_TOOL_NAME } from 'src/engine/core-modules/tool-provider/tools/execute-tool.tool';
import { LEARN_TOOLS_TOOL_NAME } from 'src/engine/core-modules/tool-provider/tools/learn-tools.tool';
import { LOAD_SKILL_TOOL_NAME } from 'src/engine/core-modules/tool-provider/tools/load-skill.tool';
import { type ToolContext } from 'src/engine/core-modules/tool-provider/types/tool-context.type';
import { type ToolOutput } from 'src/engine/core-modules/tool/types/tool-output.type';
import { UsageOperationType } from 'src/engine/core-modules/usage/enums/usage-operation-type.enum';
import {
  type LiveSubagent,
  type SubagentRun,
  type SubagentRunStore,
} from 'src/engine/metadata-modules/ai/ai-agent-execution/subagent-tools/subagent-run-store.service';
import { compactSubagentMessages } from 'src/engine/metadata-modules/ai/ai-agent-execution/subagent-tools/utils/compact-subagent-messages.util';
import { restoreLoadedSkills } from 'src/engine/metadata-modules/ai/ai-agent-execution/subagent-tools/utils/restore-loaded-skills.util';
import { AGENT_CONFIG } from 'src/engine/metadata-modules/ai/ai-agent/constants/agent-config.const';
import { repairToolCall } from 'src/engine/metadata-modules/ai/ai-agent/utils/repair-tool-call.util';
import {
  type RecruiterSteering,
  type RecruiterSteeringService,
} from 'src/engine/metadata-modules/ai/ai-chat/services/recruiter-steering.service';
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
// sections), the computer skill (screen reading, eval, tabs, Naukri MFA) and
// the search, fetch, scoring and tab-read tools.
export const SUBAGENT_DEFAULT_SKILL_NAMES: readonly string[] = [
  'sourcing',
  'computer',
];

// Vision-capable model for the sourcing subagent's computer use (screenshots).
// Falls back to the parent turn's model when OpenRouter is not configured.
export const SUBAGENT_DEFAULT_MODEL_ID =
  'openrouter/deepseek/deepseek-v4.1-flash-1214';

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
  // Let the subagent keep the recruiter posted while it works.
  'notify_recruiter',
  'send_whatsapp_file',
];

// Every subagent has these, under camelCase keys
const SUBAGENT_META_TOOL_NAMES: ReadonlySet<string> = new Set([
  LEARN_TOOLS_TOOL_NAME,
  EXECUTE_TOOL_TOOL_NAME,
  LOAD_SKILL_TOOL_NAME,
]);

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
      'Self-contained instructions for the subagent. It cannot see this conversation and cannot ask the user questions, so include every fact and constraint it needs. Say what to achieve, not how to search. When resuming, the follow-up only: the subagent still has its earlier task and work.',
    ),
  resumeRunId: z
    .string()
    .optional()
    .describe(
      'The `runId` an earlier run_subagent call in this conversation returned. Resumes that subagent with its own history (searches, tool results, reasoning it wrote down) and sends `task` as the follow-up. Use it when the user asks why it made a choice, for a detail its answer left out, or to continue or refine the same job. Omit for a new job. Runs expire after 24 hours.',
    ),
  systemPrompt: z
    .string()
    .optional()
    .describe('Extra persona or rules layered on the subagent system prompt.'),
  skillNames: z
    .array(z.string())
    .optional()
    .describe(
      `Skills whose instructions the subagent starts with. Defaults to ${JSON.stringify(SUBAGENT_DEFAULT_SKILL_NAMES)}; a list you pass replaces the defaults.`,
    ),
  skillSections: z
    .array(z.string())
    .optional()
    .describe(
      'Extra sections of the sourcing skill to start with, one per source the task will use: naukri, linkedin, harvest, bright-data, web, target-hunt. Pass it when the sources are known; the subagent loads any other section itself.',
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
    .describe(
      `Omit to run the subagent on ${SUBAGENT_DEFAULT_MODEL_ID} (falls back to the model this turn uses when unavailable).`,
    ),
  maxSteps: z.number().int().min(1).max(100).optional(),
});

export type RunSubagentInput = z.infer<typeof runSubagentInputSchema>;

type RunSubagentResult = {
  // Pass back as resumeRunId to continue this subagent. Absent when the run
  // could not be saved (no chat thread, or no store).
  runId?: string;
  resumed: boolean;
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
  subagentRunStore?: SubagentRunStore;
  streamId?: string;
  steering?: Pick<RecruiterSteering, 'guard' | 'shouldYield'>;
  relateJobs?: RecruiterSteeringService['relateJobs'];
};

const buildSubagentSystemPrompt = async ({
  name,
  systemPrompt,
  skillNames,
  skillSections,
  skillService,
  workspaceId,
  projectId,
}: {
  name: string;
  systemPrompt?: string;
  skillNames?: string[];
  skillSections?: string[];
  skillService: CreateRunSubagentToolArgs['skillService'];
  workspaceId: string;
  projectId?: string;
}): Promise<string> => {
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

  const systemPromptParts = [
    isDefined(projectId)
      ? `This chat's project has the id ${projectId}. Use it as projectId in every tool that takes one, unless the task names another project.`
      : '',
    `You are "${name}", a sourcing subagent delegated one task by Arxena's main recruiter agent which does all kinds of recruiting activities.`,
    'You work only on sourcing and have sourcing skills, tools and access to databases to fetch candidates from. You cannot ask the user questions and you cannot hand off to another agent, so finish the job and reply with the result.',
    'The other agent may come back with follow-ups about the same job. Answer them from the work above first (your searches, tool results and notes); re-run a tool only when the follow-up needs something you did not fetch or the page may have changed.',
    'Do send the recruiter short progress lines with `notify_recruiter` and screenshots with `send_whatsapp_file` (use the `fileId` from the computer result). Do so before major steps and when a screenshot shows a key state; do not spam. Write to the recruiter in the language of the task, in full words, without internal names or group codes.',
    'The task sets the goal, the facts and the limits. Where it also prescribes a method that differs from your skills or tool descriptions, follow those instead; limits on spend, people and sources always stand.',
    "Reply with the outcome, not a transcript of your steps. Apply the recruiter's criteria as given: do not add a rule of your own, or ask whether to add one.",
    isDefined(systemPrompt) ? systemPrompt : '',
    ...skillsWithSections.map(
      ({ skill, content }) => `## ${skill.label}\n\n${content}`,
    ),
  ]
    .filter((part) => part !== '')
    .join('\n\n');

  return systemPromptParts;
};

// Saving is best effort: a run that answered is still a success when Redis is
// down; it just cannot be resumed.
const subagentLogger = new Logger('RunSubagent');

const clip = (value: unknown, max = 600): string => {
  const text = typeof value === 'string' ? value : JSON.stringify(value);

  return (text ?? '').length > max ? `${text.slice(0, max)}…` : (text ?? '');
};

// One line per tool call and result, so a subagent run can be followed in the
// worker log like the main agent's steps
const logSubagentStep = (
  name: string,
  stepNumber: number,
  step: StepResult<ToolSet>,
): void => {
  for (const toolCall of step.toolCalls) {
    subagentLogger.log(
      `[SUBAGENT ${name}] #${stepNumber} call ${toolCall.toolName} ${clip(toolCall.input)}`,
    );
  }

  for (const toolResult of step.toolResults) {
    subagentLogger.log(
      `[SUBAGENT ${name}] #${stepNumber} result ${toolResult.toolName} ${clip(toolResult.output, 900)}`,
    );
  }

  if (step.toolCalls.length === 0 && step.text.trim().length > 0) {
    subagentLogger.log(
      `[SUBAGENT ${name}] #${stepNumber} text ${clip(step.text, 1500)}`,
    );
  }
};

const saveRun = async ({
  subagentRunStore,
  storedRun,
  runIdForNewRun,
  name,
  workspaceId,
  threadId,
  modelId,
  systemPrompt,
  grantedToolNames,
  messages,
}: {
  subagentRunStore?: SubagentRunStore;
  storedRun?: SubagentRun;
  runIdForNewRun: string;
  name: string;
  workspaceId: string;
  threadId?: string;
  modelId: string;
  systemPrompt: string;
  grantedToolNames: string[];
  messages: ModelMessage[];
}): Promise<string | undefined> => {
  if (!isDefined(subagentRunStore) || !isDefined(threadId)) {
    return undefined;
  }

  const now = new Date().toISOString();
  const run: SubagentRun = {
    runId: storedRun?.runId ?? runIdForNewRun,
    name,
    workspaceId,
    threadId,
    modelId,
    systemPrompt,
    grantedToolNames,
    messages: compactSubagentMessages(messages),
    resumeCount: isDefined(storedRun) ? storedRun.resumeCount + 1 : 0,
    createdAt: storedRun?.createdAt ?? now,
    updatedAt: now,
  };

  try {
    await subagentRunStore.save(run);

    return run.runId;
  } catch {
    return undefined;
  }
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
  subagentRunStore,
  streamId,
  steering,
  relateJobs,
}: CreateRunSubagentToolArgs) => {
  // This turn's finished runs. A follow-up that names the subagent but forgets
  // its runId would otherwise start one that knows nothing of the job.
  const runIdByName = new Map<string, string>();

  return {
    description:
      'Delegate a self-contained job to a focused subagent that runs its own tool loop and returns only its final answer. Use it to keep long or narrow work (multi-step sourcing, bulk data work, focused research) out of this conversation, and to run independent jobs side by side. The subagent cannot ask the user questions, so put every needed fact in `task`; ask the user first if anything is unclear. It can send the recruiter short progress lines and screenshots directly with `notify_recruiter` and `send_whatsapp_file`. The result carries a `runId`: pass it as `resumeRunId` to send a follow-up to the same subagent instead of starting over. A subagent starts with the sourcing skill and the sourcing tools; use `skillSections` to start it with the guide for each source the task names, and `toolNames` for additional grants.',
    inputSchema: runSubagentInputSchema,
    execute: async (
      parameters: RunSubagentInput,
      callOptions?: { toolCallId?: string; abortSignal?: AbortSignal },
    ): Promise<ToolOutput<RunSubagentResult>> => {
      const { workspaceId, userWorkspaceId, threadId, turnId } = toolContext;
      const {
        name: requestedName,
        task,
        resumeRunId = runIdByName.get(requestedName),
        systemPrompt,
        skillNames,
        skillSections,
        toolNames,
        maxSteps,
      } = parameters;
      let storedRun: SubagentRun | undefined;

      if (isDefined(resumeRunId)) {
        storedRun =
          isDefined(subagentRunStore) && isDefined(threadId)
            ? await subagentRunStore.get({
                workspaceId,
                threadId,
                runId: resumeRunId,
              })
            : undefined;

        // Its prompt and history call a search tool that no longer exists
        if (storedRun?.grantedToolNames.includes('run_sourcing_query')) {
          storedRun = undefined;
        }

        if (!isDefined(storedRun)) {
          return {
            success: false,
            message: `Subagent run ${resumeRunId} cannot be resumed`,
            error:
              'No saved subagent run with that runId in this conversation. It may have expired (runs are kept 24 hours) or come from another chat. Start a new run_subagent call with the full brief instead.',
          };
        }
      }

      const name = storedRun?.name ?? requestedName;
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

      const firstTask = storedRun?.messages[0]?.content;
      const live: LiveSubagent | undefined =
        isDefined(subagentRunStore) &&
        isDefined(relateJobs) &&
        isDefined(threadId) &&
        isDefined(streamId) &&
        isDefined(userWorkspaceId)
          ? {
              id: v4(),
              name,
              task: isDefined(firstTask)
                ? `${clip(firstTask, 4000)}\n\nFollow-up: ${clip(task, 4000)}`
                : clip(task, 4000),
              workspaceId,
              userWorkspaceId,
              threadId,
              streamId,
              startedAt: Date.now(),
            }
          : undefined;

      try {
        const model = await resolveModel(
          parameters.modelId ?? storedRun?.modelId ?? SUBAGENT_DEFAULT_MODEL_ID,
        ).catch((error) => {
          if (isDefined(parameters.modelId)) {
            throw error;
          }

          return resolveModel(undefined);
        });
        const subagentSystemPrompt =
          storedRun?.systemPrompt ??
          (await buildSubagentSystemPrompt({
            name,
            systemPrompt,
            skillNames,
            skillSections,
            skillService,
            workspaceId,
            projectId: toolContext.projectId,
          }));

        const restoredSkills = isDefined(storedRun)
          ? await restoreLoadedSkills({
              messages: storedRun.messages,
              skillService,
              workspaceId,
            })
          : '';

        const grantedToolNames = [
          ...new Set([
            ...(storedRun?.grantedToolNames ?? SUBAGENT_DEFAULT_TOOL_NAMES),
            ...(toolNames ?? []),
          ]),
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

        const missingToolNames = (toolNames ?? []).filter(
          (toolName) =>
            !(toolName in tools) && !SUBAGENT_META_TOOL_NAMES.has(toolName),
        );

        // Before the takeover below, so a refused run never stops a working one
        if (missingToolNames.length > 0) {
          return {
            success: false,
            message: `Subagent "${name}" was not started: missing tools ${missingToolNames.join(', ')}`,
            error: `These tools do not exist or are not enabled in this workspace: ${missingToolNames.join(', ')}. A subagent has no tools beyond this workspace's, so another run or another name will not find them. If the job needs them, tell the recruiter it cannot be done right now; otherwise call again without them.`,
          };
        }

        if (isDefined(live) && isDefined(subagentRunStore) && relateJobs) {
          // Registered before looking, so of two simultaneous starts the later
          // one always sees the earlier
          live.startedAt = Date.now();
          await subagentRunStore.setLive(live);

          const otherChatSubagents = (
            await subagentRunStore.listLive(live)
          ).filter(
            (other) =>
              other.threadId !== threadId &&
              other.startedAt < live.startedAt &&
              !isDefined(other.replacedBy),
          );

          for (const other of otherChatSubagents) {
            const relation = await relateJobs(other.task, live.task);

            subagentLogger.log(
              `[SUBAGENT ${name}] ${relation} vs running ${other.name} (thread ${other.threadId})`,
            );

            if (relation === 'SAME') {
              return {
                success: false,
                message: `Subagent "${name}" was not started: this job is already running`,
                error: `"${other.name}" has been doing this job since ${new Date(other.startedAt).toISOString()}, started from another chat with this recruiter. Its task: ${clip(other.task, 1500)}\n\nTell the recruiter it is still running and will report in that chat. If they want it done differently or stopped, call run_subagent with a task that says what changes: it takes the job over from "${other.name}".`,
              };
            }

            if (relation === 'REPLACE') {
              await subagentRunStore.setLive({ ...other, replacedBy: name });
            }
          }
        }

        let hasNoMoreAvailableCredits = false;

        reportProgress(
          'running',
          isDefined(storedRun) ? `${name} resumed` : `${name} started`,
        );

        const inputMessages: ModelMessage[] = [
          ...(storedRun?.messages ?? []),
          { role: 'user', content: task },
        ];

        for (const [toolName, tool] of Object.entries(tools)) {
          const execute = tool.execute;

          if (execute === undefined) {
            continue;
          }

          tools[toolName] = {
            ...tool,
            execute: (input: unknown, options: never) => {
              subagentLogger.log(
                `[SUBAGENT ${name}] start ${toolName} ${clip(input, 300)}`,
              );

              return execute(input, options);
            },
          } as typeof tool;
        }

        steering?.guard(tools);

        let stoppedBecause: string | undefined;
        const shouldStopEarly = async () => {
          if (await steering?.shouldYield(`${name}: ${clip(task, 1000)}`)) {
            stoppedBecause =
              'the recruiter sent a new message, which you now have. Decide what it changes: resume this run with resumeRunId and the correction, or leave it stopped';
          } else if (isDefined(live)) {
            const replacedBy = (await subagentRunStore?.listLive(live))?.find(
              ({ id }) => id === live.id,
            )?.replacedBy;

            if (isDefined(replacedBy)) {
              stoppedBecause = `the recruiter gave new instructions for this job in another chat, where "${replacedBy}" has taken it over. Do not resume it here`;
            }
          }

          return isDefined(stoppedBecause);
        };

        let subagentStepNumber = 0;
        const response = await generateText({
          model: model.model,
          system:
            restoredSkills === ''
              ? subagentSystemPrompt
              : `${subagentSystemPrompt}\n\n# Skills you loaded earlier in this job, in full\n\n${restoredSkills}`,
          messages: inputMessages,
          tools,
          maxRetries: AGENT_CONFIG.LLM_MAX_RETRIES,
          abortSignal: callOptions?.abortSignal,
          stopWhen: async (step) =>
            (await stepCountIs(maxSteps ?? AGENT_CONFIG.SUBAGENT_MAX_STEPS)(
              step,
            )) ||
            hasNoMoreAvailableCredits ||
            (await shouldStopEarly()),
          timeout: {
            stepMs: AGENT_CONFIG.SUBAGENT_STEP_TIMEOUT_MS,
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
            subagentStepNumber += 1;
            logSubagentStep(name, subagentStepNumber, step);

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
            steps.flatMap((step) =>
              step.toolCalls.map((call) => call.toolName),
            ),
          ),
        ];

        const isTruncated = response.text.length > SUBAGENT_MAX_RESULT_CHARS;
        const text = isTruncated
          ? `${response.text.slice(0, SUBAGENT_MAX_RESULT_CHARS)}\n\n[truncated: subagent answer exceeded ${SUBAGENT_MAX_RESULT_CHARS} characters]`
          : response.text;

        const runId = await saveRun({
          subagentRunStore,
          storedRun,
          runIdForNewRun: v4(),
          name,
          workspaceId,
          threadId,
          modelId: model.modelId,
          systemPrompt: subagentSystemPrompt,
          grantedToolNames,
          messages: isDefined(subagentRunStore)
            ? [...inputMessages, ...response.response.messages]
            : [],
        });

        if (isDefined(runId)) {
          runIdByName.set(name, runId);
        }

        reportProgress('completed', `${name} finished`);

        return {
          success: true,
          message: isDefined(stoppedBecause)
            ? `Subagent "${name}" stopped before finishing: ${stoppedBecause}. A background run it started, such as an AI column, may still be going.`
            : `Subagent "${name}" finished after ${steps.length} step${steps.length === 1 ? '' : 's'}.`,
          result: {
            ...(isDefined(runId) ? { runId } : {}),
            resumed: isDefined(storedRun),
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
                  isDefined(runId)
                    ? 'The subagent answer was truncated; resume it with resumeRunId and ask for the missing detail.'
                    : 'The subagent answer was truncated; re-run it and ask for a shorter answer.',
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
      } finally {
        if (isDefined(live)) {
          await subagentRunStore?.removeLive(live).catch(() => {});
        }
      }
    },
  };
};
