import { type ToolSet } from 'ai';
import { MockLanguageModelV3 } from 'ai/test';
import { type DataSource } from 'typeorm';
import { z } from 'zod';

import { type ToolRegistryService } from 'src/engine/core-modules/tool-provider/services/tool-registry.service';
import { type ToolContext } from 'src/engine/core-modules/tool-provider/types/tool-context.type';
import { createRunSubagentTool } from 'src/engine/metadata-modules/ai/ai-agent-execution/subagent-tools/run-subagent.tool';
import {
  type LiveSubagent,
  type SubagentRunStore,
} from 'src/engine/metadata-modules/ai/ai-agent-execution/subagent-tools/subagent-run-store.service';
import { type AiBillingService } from 'src/engine/metadata-modules/ai/ai-billing/services/ai-billing.service';
import { type AgentChatEventPublisherService } from 'src/engine/metadata-modules/ai/ai-chat/services/agent-chat-event-publisher.service';
import { RecruiterSteeringService } from 'src/engine/metadata-modules/ai/ai-chat/services/recruiter-steering.service';
import { type DecisionsService } from 'src/engine/metadata-modules/ai/ai-decisions/services/decisions.service';
import { type RegisteredAiModel } from 'src/engine/metadata-modules/ai/ai-models/services/ai-model-registry.service';

type QueuedMessage = { id: string; text: string; createdAt: Date };

const usage = {
  inputTokens: { total: 1, noCache: 1, cacheRead: 0, cacheWrite: 0 },
  outputTokens: { total: 1, text: 1, reasoning: 0 },
};

const callsTool = () => ({
  content: [
    {
      type: 'tool-call' as const,
      toolCallId: Math.random().toString(),
      toolName: 'run_ai_column',
      input: '{}',
    },
  ],
  finishReason: { unified: 'tool-calls' as const, raw: undefined },
  usage,
  warnings: [],
});

const answers = () => ({
  content: [{ type: 'text' as const, text: 'All graded' }],
  finishReason: { unified: 'stop' as const, raw: undefined },
  usage,
  warnings: [],
});

const buildSteeringService = (queued: QueuedMessage[], choice: string) => {
  const query = jest.fn(async (sql: string, parameters: unknown[]) => {
    if (sql.includes('UPDATE core."agentMessage"')) {
      const ids = parameters[5] as string[];

      return queued
        .splice(0)
        .filter(({ id }) => ids.includes(id))
        .map(({ id }) => ({ id }));
    }

    return sql.includes("status = 'queued'") ? [...queued] : [];
  });

  return new RecruiterSteeringService(
    { query } as unknown as DataSource,
    {
      isConfigured: () => true,
      evaluate: async () => ({
        model: 'test',
        answers: {
          dispatch: {
            type: 'choice',
            choice,
            probabilities: { [choice]: 0.9 },
          },
        },
      }),
    } as unknown as DecisionsService,
    { publish: jest.fn() } as unknown as AgentChatEventPublisherService,
  );
};

const forTurn = (service: RecruiterSteeringService) =>
  service.forTurn({
    workspaceId: '20202020-1c25-4d02-bf25-6aeccf7ea419',
    threadId: 'project-chat',
    streamId: 'stream',
    turnId: 'turn',
    userWorkspaceId: 'recruiter',
    messages: [],
  });

const buildStore = () => {
  const live = new Map<string, LiveSubagent>();
  const store: SubagentRunStore = {
    get: async () => undefined,
    save: async () => undefined,
    listLive: async () => [...live.values()],
    setLive: async (subagent) => void live.set(subagent.id, subagent),
    removeLive: async ({ id }) => void live.delete(id),
  };

  return { store, live };
};

const run = ({
  threadId = 'project-chat',
  name = 'grader',
  toolNames,
  runColumn = async () => ({ success: true }),
  doGenerate,
  ...dependencies
}: {
  threadId?: string;
  name?: string;
  toolNames?: string[];
  runColumn?: () => Promise<unknown>;
  doGenerate: () => Promise<
    ReturnType<typeof callsTool> | ReturnType<typeof answers>
  >;
} & Pick<
  Parameters<typeof createRunSubagentTool>[0],
  'subagentRunStore' | 'steering' | 'relateJobs'
>) =>
  createRunSubagentTool({
    toolRegistry: {
      getToolsByName: async () =>
        ({
          run_ai_column: {
            inputSchema: z.object({}),
            execute: runColumn,
          },
        }) as unknown as ToolSet,
    } as unknown as ToolRegistryService,
    toolContext: {
      workspaceId: 'workspace',
      userWorkspaceId: 'recruiter',
      threadId,
    } as unknown as ToolContext,
    skillService: {
      findFlatSkillsByNames: async () => [],
      findAllFlatSkills: async () => [],
    },
    aiBillingService: {
      decrementAndCheckAvailableCredits: async () => ({
        hasNoMoreAvailableCredits: false,
      }),
      calculateCost: () => 0,
      emitAiTokenUsageEvent: async () => undefined,
      billNativeWebSearchUsage: async () => undefined,
    } as unknown as AiBillingService,
    nativeToolBinder: { bind: () => ({}) },
    resolveModel: async () =>
      ({
        modelId: 'test',
        sdkPackage: '@ai-sdk/openai',
        model: new MockLanguageModelV3({ doGenerate }),
      }) as unknown as RegisteredAiModel,
    getProviderOptions: () => undefined,
    streamId: `stream-${threadId}`,
    ...dependencies,
  }).execute({ name, task: 'Grade the passing people', toolNames });

describe('run_subagent while the recruiter keeps writing', () => {
  beforeEach(() => {
    jest.useRealTimers();
  });

  it('should stop and hand a correction to the main agent when it arrives mid-run', async () => {
    const queued: QueuedMessage[] = [];
    const steering = forTurn(buildSteeringService(queued, 'STEER'));
    const runColumn = jest.fn(async () => {
      queued.push({
        id: 'correction',
        text: 'Use the regular model',
        createdAt: new Date(),
      });

      return { success: true };
    });

    const output = await run({
      doGenerate: async () => callsTool(),
      runColumn,
      steering,
      subagentRunStore: buildStore().store,
    });

    expect(runColumn).toHaveBeenCalledTimes(1);
    expect(output).toMatchObject({
      success: true,
      message: expect.stringContaining('stopped before finishing'),
      result: { runId: expect.any(String), steps: 1 },
    });

    const history = [{ role: 'user' as const, content: 'Grade them' }];

    expect((await steering.prepare(history, 'main agent')).messages).toEqual([
      ...history,
      { role: 'user', content: 'Use the regular model' },
    ]);
    // Taken in once, so the resumed subagent is free to work
    expect(await steering.shouldYield('grader')).toBe(false);
  });

  it('should skip a tool call when the recruiter says stop while the model is thinking', async () => {
    const queued: QueuedMessage[] = [];
    const steering = forTurn(buildSteeringService(queued, 'PAUSE'));
    const runColumn = jest.fn();

    const output = await run({
      doGenerate: async () => {
        queued.push({ id: 'stop', text: 'Stop', createdAt: new Date() });

        return callsTool();
      },
      runColumn,
      steering,
    });

    expect(output).toMatchObject({ success: true, result: { steps: 1 } });
    expect(runColumn).not.toHaveBeenCalled();
    await steering.prepare([], 'main agent');
    expect(await steering.shouldYield('grader')).toBe(false);
  });

  it('should keep working when the message is a separate assignment', async () => {
    const queued = [
      { id: 'other', text: 'Also draft a post', createdAt: new Date() },
    ];
    const steering = forTurn(buildSteeringService(queued, 'QUEUE'));

    expect(
      await run({ doGenerate: async () => answers(), steering }),
    ).toMatchObject({ message: expect.stringContaining('finished') });
    expect(await steering.shouldYield('grader')).toBe(false);
    expect(queued).toHaveLength(1);
  });

  it.each(['SAME', 'REPLACE', 'SEPARATE'])(
    'should leave one subagent on a job started from two chats when it is %s',
    async (relation) => {
      const { store, live } = buildStore();
      const service = buildSteeringService([], relation);
      const relateJobs = service.relateJobs.bind(service);
      let second: Awaited<ReturnType<typeof run>> | undefined;
      let steps = 0;

      const first = await run({
        threadId: 'home-chat',
        name: 'first',
        doGenerate: async () => (++steps > 2 ? answers() : callsTool()),
        runColumn: async () => {
          // startedAt has millisecond precision
          await new Promise((resolve) => setTimeout(resolve, 5));
          second ??= await run({
            name: 'second',
            doGenerate: async () => answers(),
            subagentRunStore: store,
            relateJobs,
          });

          return { success: true };
        },
        subagentRunStore: store,
        relateJobs,
      });

      expect(second?.success).toBe(relation !== 'SAME');
      expect(first.message).toContain(
        relation === 'REPLACE' ? '"second" has taken it over' : 'finished',
      );
      expect(steps).toBe(relation === 'REPLACE' ? 1 : 3);
      expect(live.size).toBe(0);
    },
  );

  it('should leave the running job alone when the new run is missing a tool', async () => {
    const { store, live } = buildStore();

    await store.setLive({
      id: 'running',
      name: 'grader',
      task: 'Grade the passing people',
      workspaceId: 'workspace',
      userWorkspaceId: 'recruiter',
      threadId: 'desk-chat',
      streamId: 'stream-desk-chat',
      startedAt: Date.now() - 1000,
    });

    const output = await run({
      doGenerate: async () => answers(),
      toolNames: ['computer'],
      subagentRunStore: store,
      relateJobs: async () => 'REPLACE',
    });

    expect(output.success).toBe(false);
    expect([...live.keys()]).toEqual(['running']);
    expect(live.get('running')?.replacedBy).toBeUndefined();
  });
});
