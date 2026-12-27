import { WorkspaceQueryService } from 'src/engine/core-modules/workspace-modifications/workspace-modifications.service';

describe('WorkspaceQueryService.getWorkspaceChatCompletionClient', () => {
  const buildService = ({
    workspace,
    providerConfig,
  }: {
    workspace: { id: string; fastModel?: string; smartModel?: string } | null;
    providerConfig: {
      apiKey: string;
      baseUrl?: string;
      model: string;
      supportsStructuredOutputs: boolean;
      providerName?: string;
      registryModelId?: string;
      keySource?: 'platform' | 'workspace';
    } | null;
  }) => {
    const workspaceRepository = {
      findOne: jest.fn().mockResolvedValue(workspace),
    };
    const aiModelRegistryService = {
      resolveOpenAiCompatibleProviderConfig: jest
        .fn()
        .mockResolvedValue(providerConfig),
    };

    const createChatClient = jest.fn();
    const meteredLlmService = { createChatClient };

    const service = new WorkspaceQueryService(
      workspaceRepository as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      aiModelRegistryService as never,
      meteredLlmService as never,
    );

    return { service, aiModelRegistryService, createChatClient };
  };

  it('uses the workspace model provider instead of the legacy openaikey column', async () => {
    const { service, aiModelRegistryService, createChatClient } = buildService({
      workspace: {
        id: 'workspace-1',
        fastModel: 'default-fast-model',
        smartModel: 'openrouter/deepseek/deepseek-v4.1-flash-1214',
      },
      providerConfig: {
        apiKey: 'openrouter-key',
        baseUrl: 'https://openrouter.ai/api/v1',
        model: 'deepseek/deepseek-v4.1-flash-1214',
        supportsStructuredOutputs: true,
        providerName: 'openrouter',
        registryModelId: 'openrouter/deepseek/deepseek-v4.1-flash-1214',
        keySource: 'workspace',
      },
    });

    const result =
      await service.getWorkspaceChatCompletionClient('workspace-1');

    expect(
      aiModelRegistryService.resolveOpenAiCompatibleProviderConfig,
    ).toHaveBeenCalledWith({
      modelId: 'openrouter/deepseek/deepseek-v4.1-flash-1214',
      workspaceId: 'workspace-1',
    });
    expect(result).not.toBeNull();
    expect(result?.model).toBe('deepseek/deepseek-v4.1-flash-1214');
    expect(result?.supportsStructuredOutputs).toBe(true);
    // On the workspace's own key the call is recorded, not charged
    expect(createChatClient).toHaveBeenCalledWith(
      expect.objectContaining({
        workspaceId: 'workspace-1',
        keySource: 'workspace',
        registryModelId: 'openrouter/deepseek/deepseek-v4.1-flash-1214',
      }),
      expect.objectContaining({ baseURL: 'https://openrouter.ai/api/v1' }),
    );
    expect(result?.reasoningParams).toEqual({
      reasoning: { exclude: true },
      provider: { require_parameters: true },
    });
  });

  it('does not send OpenRouter reasoning params to other providers', async () => {
    const { service } = buildService({
      workspace: { id: 'workspace-1', smartModel: 'openai/gpt-4o' },
      providerConfig: {
        apiKey: 'openai-key',
        model: 'gpt-4o',
        supportsStructuredOutputs: true,
        providerName: 'openai',
      },
    });

    const result =
      await service.getWorkspaceChatCompletionClient('workspace-1');

    expect(result?.reasoningParams).toEqual({});
  });

  describe('when no provider resolves', () => {
    const originalOpenRouterKey = process.env.OPENROUTER_API_KEY;

    afterEach(() => {
      if (originalOpenRouterKey === undefined) {
        delete process.env.OPENROUTER_API_KEY;
      } else {
        process.env.OPENROUTER_API_KEY = originalOpenRouterKey;
      }
    });

    const buildUnresolvedService = () =>
      buildService({
        workspace: { id: 'workspace-1', smartModel: 'openrouter/unknown' },
        providerConfig: null,
      });

    it('falls back to DeepSeek on OpenRouter', async () => {
      process.env.OPENROUTER_API_KEY = 'openrouter-key';

      const { service, createChatClient } = buildUnresolvedService();
      const result =
        await service.getWorkspaceChatCompletionClient('workspace-1');

      expect(result?.model).toBe('deepseek/deepseek-v4.1-flash-1214');
      expect(createChatClient).toHaveBeenCalledWith(
        { workspaceId: 'workspace-1', feature: 'AI_BACKGROUND' },
        expect.objectContaining({ baseURL: 'https://openrouter.ai/api/v1' }),
      );
      expect(result?.reasoningParams.reasoning).toEqual({ exclude: true });
    });

    it('returns null when OpenRouter has no key either', async () => {
      delete process.env.OPENROUTER_API_KEY;

      await expect(
        buildUnresolvedService().service.getWorkspaceChatCompletionClient(
          'workspace-1',
        ),
      ).resolves.toBeNull();
    });
  });

  it('returns null when the workspace does not exist', async () => {
    const { service } = buildService({
      workspace: null,
      providerConfig: null,
    });

    await expect(
      service.getWorkspaceChatCompletionClient('workspace-1'),
    ).resolves.toBeNull();
  });
});
