import { type ToolRegistryService } from 'src/engine/core-modules/tool-provider/services/tool-registry.service';
import { type ToolContext } from 'src/engine/core-modules/tool-provider/types/tool-context.type';
import { type AiBillingService } from 'src/engine/metadata-modules/ai/ai-billing/services/ai-billing.service';
import { type RegisteredAiModel } from 'src/engine/metadata-modules/ai/ai-models/services/ai-model-registry.service';
import { type SkillService } from 'src/engine/metadata-modules/skill/skill.service';
import {
  RUN_SUBAGENT_TOOL_NAME,
  createRunSubagentTool,
  type RunSubagentInput,
} from 'src/engine/metadata-modules/ai/ai-agent-execution/subagent-tools/run-subagent.tool';
import {
  type SubagentRun,
  type SubagentRunStore,
} from 'src/engine/metadata-modules/ai/ai-agent-execution/subagent-tools/subagent-run-store.service';

jest.mock('ai', () => ({
  ...jest.requireActual('ai'),
  generateText: jest.fn(),
}));

const { generateText } = jest.requireMock('ai') as {
  generateText: jest.Mock;
};

const WORKSPACE_ID = 'workspace-1';
const USER_WORKSPACE_ID = 'user-workspace-1';

const buildModel = (modelId = 'openai/gpt-4.1'): RegisteredAiModel =>
  ({
    modelId,
    sdkPackage: '@ai-sdk/openai',
    model: { modelId },
  }) as unknown as RegisteredAiModel;

const buildSkillService = (
  findFlatSkillsByNames = jest.fn().mockResolvedValue([]),
) =>
  ({ findFlatSkillsByNames, findAllFlatSkills: jest.fn() }) as unknown as Pick<
    SkillService,
    'findFlatSkillsByNames' | 'findAllFlatSkills'
  >;

const buildTool = ({
  toolRegistry = {
    getToolsByName: jest.fn().mockResolvedValue({}),
  } as unknown as ToolRegistryService,
  skillService = buildSkillService(),
  aiBillingService = {
    decrementAndCheckAvailableCredits: jest
      .fn()
      .mockResolvedValue({ hasNoMoreAvailableCredits: false }),
    calculateCost: jest.fn().mockReturnValue(0.1),
    emitAiTokenUsageEvent: jest.fn().mockResolvedValue(undefined),
    billNativeWebSearchUsage: jest.fn().mockResolvedValue(undefined),
  } as unknown as AiBillingService,
  nativeToolBinder = { bind: jest.fn().mockReturnValue({}) },
  resolveModel = jest.fn().mockResolvedValue(buildModel()),
  onToolProgress = jest.fn(),
  subagentRunStore,
  threadId,
}: {
  toolRegistry?: ToolRegistryService;
  skillService?: Pick<
    SkillService,
    'findFlatSkillsByNames' | 'findAllFlatSkills'
  >;
  aiBillingService?: AiBillingService;
  nativeToolBinder?: { bind: jest.Mock };
  resolveModel?: jest.Mock;
  onToolProgress?: jest.Mock;
  subagentRunStore?: SubagentRunStore;
  threadId?: string;
} = {}) =>
  createRunSubagentTool({
    toolRegistry,
    toolContext: {
      workspaceId: WORKSPACE_ID,
      userWorkspaceId: USER_WORKSPACE_ID,
      threadId,
      onToolProgress,
    } as unknown as ToolContext,
    skillService,
    aiBillingService,
    nativeToolBinder,
    resolveModel,
    getProviderOptions: () => undefined,
    subagentRunStore,
  });

const execute = (
  tool: { execute: unknown },
  input: RunSubagentInput,
  callOptions?: { toolCallId?: string },
) =>
  (
    tool.execute as (
      parameters: RunSubagentInput,
      callOptions?: { toolCallId?: string },
    ) => Promise<unknown>
  )(input, callOptions);

describe('run_subagent tool', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('is named run_subagent', () => {
    expect(RUN_SUBAGENT_TOOL_NAME).toBe('run_subagent');
  });

  it('starts with the sourcing skill and the sourcing tools by default', async () => {
    const getToolsByName = jest.fn().mockResolvedValue({});
    const findFlatSkillsByNames = jest
      .fn()
      .mockResolvedValue([
        { name: 'sourcing', label: 'Sourcing', content: 'FIND PEOPLE RULES' },
      ]);

    generateText.mockResolvedValue({
      text: 'done',
      usage: { inputTokens: 1, outputTokens: 1 },
      steps: [],
    });

    const tool = buildTool({
      toolRegistry: { getToolsByName } as unknown as ToolRegistryService,
      skillService: buildSkillService(findFlatSkillsByNames),
    });

    await execute(tool, {
      name: 'people-sourcer',
      task: 'Find CTOs at fintechs in India',
    });

    expect(findFlatSkillsByNames).toHaveBeenCalledWith(
      ['sourcing', 'computer'],
      WORKSPACE_ID,
    );
    expect(generateText.mock.calls[0][0].system).toContain('FIND PEOPLE RULES');
    expect(getToolsByName).toHaveBeenCalledWith(
      expect.arrayContaining([
        'search_naukri_resdex',
        'search_linkedin_sales_navigator_people',
        'search_linkedin_parameters',
        'search_harvest_leads',
        'search_bright_data_people',
        'fetch_linkedin_profiles',
        'computer',
        'start_naukri_mfa_login',
        'check_naukri_mfa_login',
        'notify_recruiter',
        'send_whatsapp_file',
      ]),
      expect.anything(),
      expect.objectContaining({ spillLargeOutput: true }),
    );
    expect(generateText.mock.calls[0][0].system).toContain('notify_recruiter');
    expect(generateText.mock.calls[0][0].system).toContain(
      'send_whatsapp_file',
    );
  });

  it('does not grant the disabled sourcing tools to the subagent', async () => {
    const getToolsByName = jest.fn().mockResolvedValue({});

    generateText.mockResolvedValue({
      text: 'done',
      usage: { inputTokens: 1, outputTokens: 1 },
      steps: [],
    });

    await execute(
      buildTool({
        toolRegistry: { getToolsByName } as unknown as ToolRegistryService,
      }),
      { name: 'people-sourcer', task: 'Find people' },
    );

    const grantedNames: string[] = getToolsByName.mock.calls[0][0];

    expect(grantedNames).not.toContain('find_candidate_in_arxena_internal');
    expect(grantedNames).not.toContain('search_people_index');
    expect(grantedNames).not.toContain('search_wikidata_companies');
    expect(grantedNames).not.toContain('search_apollo_people');
    expect(grantedNames).not.toContain('search_apollo_companies');
    expect(grantedNames).not.toContain('search_bright_data_business');
  });

  it('puts the caller system prompt and loaded skills into the subagent system prompt', async () => {
    generateText.mockResolvedValue({
      text: 'done',
      usage: { inputTokens: 1, outputTokens: 1 },
      steps: [],
    });

    const tool = buildTool({
      skillService: buildSkillService(
        jest.fn().mockResolvedValue([
          {
            name: 'sourcing',
            label: 'Sourcing',
            content: 'FIND PEOPLE RULES',
          },
        ]),
      ),
    });

    await execute(tool, {
      name: 'people-sourcer',
      task: 'Find CTOs at fintechs in India',
      systemPrompt: 'Be terse.',
      skillNames: ['sourcing'],
    });

    const { system, messages } = generateText.mock.calls[0][0];

    expect(system).toContain('Be terse.');
    expect(system).toContain('FIND PEOPLE RULES');
    expect(messages).toEqual([
      { role: 'user', content: 'Find CTOs at fintechs in India' },
    ]);
  });

  it('adds requested tool names on top of the sourcing tools', async () => {
    const findPeople = { description: 'find people', execute: jest.fn() };
    const getToolsByName = jest.fn().mockResolvedValue({
      find_people: findPeople,
    });

    generateText.mockResolvedValue({
      text: 'done',
      usage: { inputTokens: 1, outputTokens: 1 },
      steps: [],
    });

    const tool = buildTool({
      toolRegistry: { getToolsByName } as unknown as ToolRegistryService,
    });

    await execute(tool, {
      name: 'people-sourcer',
      task: 'Find people',
      toolNames: ['find_people'],
    });

    expect(getToolsByName).toHaveBeenCalledWith(
      expect.arrayContaining(['find_people', 'search_naukri_resdex']),
      expect.anything(),
      expect.objectContaining({ spillLargeOutput: true }),
    );
    expect(generateText.mock.calls[0][0].tools).toHaveProperty('find_people');
  });

  it('refuses to start when a requested tool does not exist', async () => {
    const result = (await execute(buildTool(), {
      name: 'naukri-credits-check',
      task: 'Read the Resdex credits',
      toolNames: ['computer', 'learn_tools'],
    })) as { success: boolean; message: string; error: string };

    expect(result.success).toBe(false);
    expect(result.message).toContain('missing tools computer');
    expect(result.error).not.toContain('learn_tools');
    expect(generateText).not.toHaveBeenCalled();
  });

  it('returns only the subagent text plus the tools it called', async () => {
    generateText.mockResolvedValue({
      text: 'Found 12 CTOs.',
      usage: { inputTokens: 10, outputTokens: 5 },
      steps: [
        { toolCalls: [{ toolName: 'execute_tool' }] },
        {
          toolCalls: [
            { toolName: 'execute_tool' },
            { toolName: 'learn_tools' },
          ],
        },
      ],
    });

    const output = await execute(buildTool(), {
      name: 'people-sourcer',
      task: 'Find people',
    });

    expect(output).toMatchObject({
      success: true,
      result: {
        name: 'people-sourcer',
        text: 'Found 12 CTOs.',
        steps: 2,
        toolNamesCalled: ['execute_tool', 'learn_tools'],
      },
    });
  });

  it('defaults to DeepSeek V4.1 Flash via OpenRouter when no modelId is given', async () => {
    generateText.mockResolvedValue({
      text: 'done',
      usage: { inputTokens: 1, outputTokens: 1 },
      steps: [],
    });

    const resolveModel = jest
      .fn()
      .mockResolvedValue(
        buildModel('openrouter/deepseek/deepseek-v4.1-flash-1214'),
      );

    await execute(buildTool({ resolveModel }), {
      name: 'helper',
      task: 'Do it',
    });

    expect(resolveModel).toHaveBeenCalledWith(
      'openrouter/deepseek/deepseek-v4.1-flash-1214',
    );
    expect(generateText.mock.calls[0][0].model).toEqual({
      modelId: 'openrouter/deepseek/deepseek-v4.1-flash-1214',
    });
  });

  it('falls back to the parent model when the default model is unavailable', async () => {
    generateText.mockResolvedValue({
      text: 'done',
      usage: { inputTokens: 1, outputTokens: 1 },
      steps: [],
    });

    const resolveModel = jest
      .fn()
      .mockRejectedValueOnce(new Error('Model not found in registry.'))
      .mockResolvedValueOnce(buildModel('parent/model'));

    await execute(buildTool({ resolveModel }), {
      name: 'helper',
      task: 'Do it',
    });

    expect(resolveModel).toHaveBeenNthCalledWith(
      1,
      'openrouter/deepseek/deepseek-v4.1-flash-1214',
    );
    expect(resolveModel).toHaveBeenNthCalledWith(2, undefined);
    expect(generateText.mock.calls[0][0].model).toEqual({
      modelId: 'parent/model',
    });
  });

  it('binds native web search when the model supports it and bills the calls', async () => {
    const webSearchTool = { description: 'web search', execute: jest.fn() };
    const nativeToolBinder = {
      bind: jest.fn().mockReturnValue({ web_search: webSearchTool }),
    };
    const billNativeWebSearchUsage = jest.fn().mockResolvedValue(undefined);

    generateText.mockResolvedValue({
      text: 'done',
      usage: { inputTokens: 1, outputTokens: 1 },
      steps: [{ toolCalls: [{ toolName: 'web_search' }] }],
    });

    await execute(
      buildTool({
        nativeToolBinder,
        aiBillingService: {
          decrementAndCheckAvailableCredits: jest
            .fn()
            .mockResolvedValue({ hasNoMoreAvailableCredits: false }),
          calculateCost: jest.fn().mockReturnValue(0.1),
          emitAiTokenUsageEvent: jest.fn().mockResolvedValue(undefined),
          billNativeWebSearchUsage,
        } as unknown as AiBillingService,
      }),
      { name: 'people-sourcer', task: 'Find people' },
    );

    expect(nativeToolBinder.bind).toHaveBeenCalledWith(
      expect.objectContaining({ sdkPackage: '@ai-sdk/openai' }),
      { webSearch: true },
    );
    expect(generateText.mock.calls[0][0].tools).toHaveProperty('web_search');
    expect(billNativeWebSearchUsage).toHaveBeenCalledWith(
      1,
      WORKSPACE_ID,
      'openai/gpt-4.1',
      USER_WORKSPACE_ID,
    );
  });

  it('degrades to a failed tool output instead of throwing', async () => {
    generateText.mockRejectedValue(new Error('provider exploded'));

    const output = await execute(buildTool(), {
      name: 'helper',
      task: 'Do it',
    });

    expect(output).toMatchObject({
      success: false,
      message: 'Subagent "helper" failed',
      error: 'provider exploded',
    });
  });

  describe('resumable runs', () => {
    const THREAD_ID = 'thread-1';

    const buildStore = (storedRun?: SubagentRun) => {
      const get = jest.fn().mockResolvedValue(storedRun);
      const save = jest.fn().mockResolvedValue(undefined);

      const store: SubagentRunStore = {
        get,
        save,
        listLive: jest.fn(),
        setLive: jest.fn(),
        removeLive: jest.fn(),
      };

      return { store, get, save };
    };

    const responseMessages = [
      {
        role: 'assistant',
        content: [{ type: 'text', text: 'Found 12, dropped 3 for location' }],
      },
    ];

    it('saves a new run and returns its runId', async () => {
      const { store, save } = buildStore();

      generateText.mockResolvedValue({
        text: 'Found 12',
        usage: { inputTokens: 1, outputTokens: 1 },
        steps: [],
        response: { messages: responseMessages },
      });

      const result = (await execute(
        buildTool({ subagentRunStore: store, threadId: THREAD_ID }),
        { name: 'naukri-sourcer', task: 'Find ops heads' },
      )) as { result: { runId: string; resumed: boolean } };

      expect(result.result.runId).toEqual(expect.any(String));
      expect(result.result.resumed).toBe(false);
      expect(save).toHaveBeenCalledWith(
        expect.objectContaining({
          runId: result.result.runId,
          name: 'naukri-sourcer',
          workspaceId: WORKSPACE_ID,
          threadId: THREAD_ID,
          resumeCount: 0,
          messages: [
            { role: 'user', content: 'Find ops heads' },
            ...responseMessages,
          ],
        }),
      );
    });

    it('does not return a runId outside a chat thread', async () => {
      const { store, save } = buildStore();

      generateText.mockResolvedValue({
        text: 'done',
        usage: { inputTokens: 1, outputTokens: 1 },
        steps: [],
        response: { messages: [] },
      });

      const result = (await execute(buildTool({ subagentRunStore: store }), {
        name: 'sourcer',
        task: 'Find people',
      })) as { result: { runId?: string } };

      expect(result.result.runId).toBeUndefined();
      expect(save).not.toHaveBeenCalled();
    });

    it('resumes a saved run with its own history, prompt and model', async () => {
      const storedRun: SubagentRun = {
        runId: 'run-1',
        name: 'naukri-sourcer',
        workspaceId: WORKSPACE_ID,
        threadId: THREAD_ID,
        modelId: 'openrouter/deepseek/deepseek-v4.1-flash-1214',
        systemPrompt: 'STORED SYSTEM PROMPT',
        grantedToolNames: ['computer'],
        messages: [
          { role: 'user', content: 'Find ops heads' },
          {
            role: 'assistant',
            content: [{ type: 'text', text: 'Found 12, dropped 3' }],
          },
        ],
        resumeCount: 0,
        createdAt: '2026-12-19T00:00:00.000Z',
        updatedAt: '2026-12-19T00:00:00.000Z',
      };
      const { store, get, save } = buildStore(storedRun);
      const findFlatSkillsByNames = jest.fn().mockResolvedValue([]);
      const resolveModel = jest
        .fn()
        .mockResolvedValue(buildModel(storedRun.modelId));

      generateText.mockResolvedValue({
        text: 'The 3 were outside Gujarat',
        usage: { inputTokens: 1, outputTokens: 1 },
        steps: [],
        response: { messages: responseMessages },
      });

      const result = (await execute(
        buildTool({
          subagentRunStore: store,
          threadId: THREAD_ID,
          resolveModel,
          skillService: buildSkillService(findFlatSkillsByNames),
        }),
        {
          name: 'ignored-name',
          task: 'Why did you drop 3?',
          resumeRunId: 'run-1',
        },
      )) as { success: boolean; result: { runId: string; resumed: boolean } };

      expect(get).toHaveBeenCalledWith({
        workspaceId: WORKSPACE_ID,
        threadId: THREAD_ID,
        runId: 'run-1',
      });
      expect(findFlatSkillsByNames).not.toHaveBeenCalled();
      expect(resolveModel).toHaveBeenCalledWith(storedRun.modelId);
      expect(generateText).toHaveBeenCalledWith(
        expect.objectContaining({
          system: 'STORED SYSTEM PROMPT',
          messages: [
            ...storedRun.messages,
            { role: 'user', content: 'Why did you drop 3?' },
          ],
        }),
      );
      expect(result.success).toBe(true);
      expect(result.result).toEqual(
        expect.objectContaining({
          runId: 'run-1',
          resumed: true,
          name: 'naukri-sourcer',
        }),
      );
      expect(save).toHaveBeenCalledWith(
        expect.objectContaining({
          runId: 'run-1',
          resumeCount: 1,
          createdAt: storedRun.createdAt,
        }),
      );
    });

    it('gives a resumed run the skills it loaded itself, without saving them twice', async () => {
      const storedRun: SubagentRun = {
        runId: 'run-1',
        name: 'naukri-sourcer',
        workspaceId: WORKSPACE_ID,
        threadId: THREAD_ID,
        modelId: 'openrouter/deepseek/deepseek-v4.1-flash-1214',
        systemPrompt: 'STORED SYSTEM PROMPT',
        grantedToolNames: ['computer'],
        messages: [
          { role: 'user', content: 'Find ops heads' },
          {
            role: 'assistant',
            content: [
              {
                type: 'tool-call',
                toolCallId: 'call-1',
                toolName: 'loadSkills',
                input: { skillNames: ['sourcing'], sections: ['naukri'] },
              },
            ],
          },
          {
            role: 'tool',
            content: [
              {
                type: 'tool-result',
                toolCallId: 'call-1',
                toolName: 'loadSkills',
                output: { type: 'text', value: 'Sour… [trimmed]' },
              },
            ],
          },
        ],
        resumeCount: 0,
        createdAt: '2026-12-19T00:00:00.000Z',
        updatedAt: '2026-12-19T00:00:00.000Z',
      };
      const { store, save } = buildStore(storedRun);

      generateText.mockResolvedValue({
        text: 'done',
        usage: { inputTokens: 1, outputTokens: 1 },
        steps: [],
        response: { messages: [] },
      });

      await execute(
        buildTool({
          subagentRunStore: store,
          threadId: THREAD_ID,
          skillService: buildSkillService(
            jest.fn().mockResolvedValue([
              {
                name: 'sourcing',
                label: 'Sourcing',
                content:
                  'HEAD\n<!-- skill-section:naukri -->\nNAUKRI GUIDE\n<!-- skill-section:web -->\nWEB GUIDE',
              },
            ]),
          ),
        }),
        { name: 'x', task: 'Go on', resumeRunId: 'run-1' },
      );

      const { system } = generateText.mock.lastCall[0];

      expect(system).toContain('STORED SYSTEM PROMPT');
      expect(system).toContain('NAUKRI GUIDE');
      expect(system).not.toContain('WEB GUIDE');
      expect(save).toHaveBeenCalledWith(
        expect.objectContaining({ systemPrompt: 'STORED SYSTEM PROMPT' }),
      );
    });

    it('continues the same subagent when a follow-up in the turn leaves out the runId', async () => {
      const storedRun: SubagentRun = {
        runId: 'run-1',
        name: 'naukri-sourcer',
        workspaceId: WORKSPACE_ID,
        threadId: THREAD_ID,
        modelId: 'openrouter/deepseek/deepseek-v4.1-flash-1214',
        systemPrompt: 'STORED SYSTEM PROMPT',
        grantedToolNames: ['computer'],
        messages: [
          { role: 'user', content: 'Find ops heads' },
          {
            role: 'assistant',
            content: [{ type: 'text', text: 'Found 12, dropped 3' }],
          },
        ],
        resumeCount: 0,
        createdAt: '2026-12-19T00:00:00.000Z',
        updatedAt: '2026-12-19T00:00:00.000Z',
      };
      const { store, get } = buildStore(storedRun);
      const tool = buildTool({ subagentRunStore: store, threadId: THREAD_ID });

      await execute(tool, {
        name: 'naukri-sourcer',
        task: 'First.',
        resumeRunId: 'run-1',
      });
      get.mockClear();
      const followUp = (await execute(tool, {
        name: 'naukri-sourcer',
        task: 'And the rest?',
      })) as { result: { resumed: boolean } };

      expect(get).toHaveBeenCalledWith(
        expect.objectContaining({ runId: 'run-1' }),
      );
      expect(followUp.result.resumed).toBe(true);
    });

    it('refuses to resume an unknown or expired run without running anything', async () => {
      const { store } = buildStore(undefined);

      const result = (await execute(
        buildTool({ subagentRunStore: store, threadId: THREAD_ID }),
        { name: 'sourcer', task: 'Why?', resumeRunId: 'gone' },
      )) as { success: boolean; error: string };

      expect(result.success).toBe(false);
      expect(result.error).toContain('expired');
      expect(generateText).not.toHaveBeenCalled();
    });
  });
});
