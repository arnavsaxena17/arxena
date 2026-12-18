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
} = {}) =>
  createRunSubagentTool({
    toolRegistry,
    toolContext: {
      workspaceId: WORKSPACE_ID,
      userWorkspaceId: USER_WORKSPACE_ID,
      onToolProgress,
    } as unknown as ToolContext,
    skillService,
    aiBillingService,
    nativeToolBinder,
    resolveModel,
    getProviderOptions: () => undefined,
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
    const findFlatSkillsByNames = jest.fn().mockResolvedValue([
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
      ['sourcing'],
      WORKSPACE_ID,
    );
    expect(generateText.mock.calls[0][0].system).toContain(
      'FIND PEOPLE RULES',
    );
    expect(getToolsByName).toHaveBeenCalledWith(
      expect.arrayContaining(['run_sourcing_query', 'fetch_profiles', 'computer']),
      expect.anything(),
      expect.objectContaining({ spillLargeOutput: true }),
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
          { name: 'sourcing', label: 'Sourcing', content: 'FIND PEOPLE RULES' },
        ]),
      ),
    });

    await execute(tool, {
      name: 'people-sourcer',
      task: 'Find CTOs at fintechs in India',
      systemPrompt: 'Be terse.',
      skillNames: ['sourcing'],
    });

    const { system, prompt } = generateText.mock.calls[0][0];

    expect(system).toContain('Be terse.');
    expect(system).toContain('FIND PEOPLE RULES');
    expect(prompt).toBe('Find CTOs at fintechs in India');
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
      expect.arrayContaining(['find_people', 'run_sourcing_query']),
      expect.anything(),
      expect.objectContaining({ spillLargeOutput: true }),
    );
    expect(generateText.mock.calls[0][0].tools).toHaveProperty('find_people');
  });

  it('returns only the subagent text plus the tools it called', async () => {
    generateText.mockResolvedValue({
      text: 'Found 12 CTOs.',
      usage: { inputTokens: 10, outputTokens: 5 },
      steps: [
        { toolCalls: [{ toolName: 'execute_tool' }] },
        { toolCalls: [{ toolName: 'execute_tool' }, { toolName: 'learn_tools' }] },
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

  it('inherits the parent model when no modelId is given', async () => {
    generateText.mockResolvedValue({
      text: 'done',
      usage: { inputTokens: 1, outputTokens: 1 },
      steps: [],
    });

    const resolveModel = jest.fn().mockResolvedValue(buildModel('parent/model'));

    await execute(buildTool({ resolveModel }), {
      name: 'helper',
      task: 'Do it',
    });

    expect(resolveModel).toHaveBeenCalledWith(undefined);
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
});
