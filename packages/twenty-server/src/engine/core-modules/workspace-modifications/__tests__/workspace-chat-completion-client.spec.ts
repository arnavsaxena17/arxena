import { WorkspaceQueryService } from 'src/engine/core-modules/workspace-modifications/workspace-modifications.service';

describe('WorkspaceQueryService.getWorkspaceChatCompletionClient', () => {
  const buildService = ({
    workspace,
    providerConfig,
    legacyOpenAiKey,
  }: {
    workspace: { id: string; fastModel?: string; smartModel?: string } | null;
    providerConfig: {
      apiKey: string;
      baseUrl?: string;
      model: string;
      supportsStructuredOutputs: boolean;
      providerName?: string;
    } | null;
    legacyOpenAiKey?: string | null;
  }) => {
    const workspaceRepository = {
      findOne: jest.fn().mockResolvedValue(workspace),
    };
    const aiModelRegistryService = {
      resolveOpenAiCompatibleProviderConfig: jest
        .fn()
        .mockResolvedValue(providerConfig),
    };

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
    );

    jest
      .spyOn(service, 'getWorkspaceApiKey')
      .mockResolvedValue(legacyOpenAiKey ?? null);

    return { service, aiModelRegistryService };
  };

  it('uses the workspace model provider instead of the legacy openaikey column', async () => {
    const { service, aiModelRegistryService } = buildService({
      workspace: {
        id: 'workspace-1',
        fastModel: 'default-fast-model',
        smartModel: 'openrouter/deepseek/deepseek-v4.1-flash-1017',
      },
      providerConfig: {
        apiKey: 'openrouter-key',
        baseUrl: 'https://openrouter.ai/api/v1',
        model: 'deepseek/deepseek-v4.1-flash-1017',
        supportsStructuredOutputs: true,
        providerName: 'openrouter',
      },
      legacyOpenAiKey: null,
    });

    const result =
      await service.getWorkspaceChatCompletionClient('workspace-1');

    expect(
      aiModelRegistryService.resolveOpenAiCompatibleProviderConfig,
    ).toHaveBeenCalledWith({
      modelId: 'openrouter/deepseek/deepseek-v4.1-flash-1017',
      workspaceId: 'workspace-1',
    });
    expect(result).not.toBeNull();
    expect(result?.model).toBe('deepseek/deepseek-v4.1-flash-1017');
    expect(result?.supportsStructuredOutputs).toBe(true);
    expect(result?.client.baseURL).toBe('https://openrouter.ai/api/v1');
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
      legacyOpenAiKey: null,
    });

    const result =
      await service.getWorkspaceChatCompletionClient('workspace-1');

    expect(result?.reasoningParams).toEqual({});
  });

  it('falls back to the legacy OpenAI key when no provider resolves', async () => {
    const { service } = buildService({
      workspace: { id: 'workspace-1', smartModel: 'openrouter/unknown' },
      providerConfig: null,
      legacyOpenAiKey: 'legacy-openai-key',
    });

    const result =
      await service.getWorkspaceChatCompletionClient('workspace-1');

    expect(result).not.toBeNull();
    expect(result?.model).toBe('gpt-4o');
    expect(result?.client.baseURL).toBe('https://api.openai.com/v1');
  });

  it('returns null when neither a provider nor a legacy key is configured', async () => {
    const { service } = buildService({
      workspace: { id: 'workspace-1', smartModel: 'openrouter/unknown' },
      providerConfig: null,
      legacyOpenAiKey: null,
    });

    await expect(
      service.getWorkspaceChatCompletionClient('workspace-1'),
    ).resolves.toBeNull();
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
