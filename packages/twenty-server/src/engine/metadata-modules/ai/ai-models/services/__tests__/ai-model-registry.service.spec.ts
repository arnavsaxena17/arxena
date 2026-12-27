import { Test, type TestingModule } from '@nestjs/testing';

import { ConfigGroupHashService } from 'src/engine/core-modules/twenty-config/services/config-group-hash.service';
import { TwentyConfigService } from 'src/engine/core-modules/twenty-config/twenty-config.service';
import { AiModelPreferencesService } from 'src/engine/metadata-modules/ai/ai-models/services/ai-model-preferences.service';
import { AiModelRegistryService } from 'src/engine/metadata-modules/ai/ai-models/services/ai-model-registry.service';
import { ProviderConfigService } from 'src/engine/metadata-modules/ai/ai-models/services/provider-config.service';
import { SdkProviderFactoryService } from 'src/engine/metadata-modules/ai/ai-models/services/sdk-provider-factory.service';
import { AiProviderCredentialsService } from 'src/engine/metadata-modules/ai/ai-provider-credentials/services/ai-provider-credentials.service';
import { AUTO_SELECT_SMART_MODEL_ID } from 'twenty-shared/constants';

describe('AiModelRegistryService', () => {
  let service: AiModelRegistryService;
  let mockConfigService: jest.Mocked<TwentyConfigService>;
  let mockPreferencesService: {
    getPreferences: jest.Mock;
    getRecommendedModelIds: jest.Mock;
  };

  beforeEach(async () => {
    mockConfigService = {
      get: jest.fn().mockReturnValue({}),
    } as any;

    const mockProviderConfigService = {
      getResolvedProviders: jest.fn().mockReturnValue({}),
    };

    mockPreferencesService = {
      getPreferences: jest.fn().mockReturnValue({}),
      getRecommendedModelIds: jest.fn().mockReturnValue(new Set()),
    };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        AiModelRegistryService,
        {
          provide: TwentyConfigService,
          useValue: mockConfigService,
        },
        {
          provide: ProviderConfigService,
          useValue: mockProviderConfigService,
        },
        {
          provide: SdkProviderFactoryService,
          useValue: { clearCache: jest.fn() },
        },
        {
          provide: AiModelPreferencesService,
          useValue: mockPreferencesService,
        },
        {
          provide: ConfigGroupHashService,
          useValue: { computeHash: jest.fn().mockReturnValue('') },
        },
        {
          provide: AiProviderCredentialsService,
          useValue: {},
        },
      ],
    }).compile();

    service = module.get<AiModelRegistryService>(AiModelRegistryService);
  });

  it('should throw when no models are available for AUTO_SELECT_SMART_MODEL_ID', () => {
    expect(() =>
      service.getEffectiveModelConfig(AUTO_SELECT_SMART_MODEL_ID),
    ).toThrow(
      'No AI models are available. Configure at least one AI provider.',
    );
  });

  it('should return effective model config for AUTO_SELECT_SMART_MODEL_ID when models are available', () => {
    jest.spyOn(service, 'getAvailableModels').mockReturnValue([
      {
        modelId: 'openai/gpt-5.2',
        sdkPackage: '@ai-sdk/openai',
        model: {} as any,
        rawProvider: {},
      },
    ]);

    jest.spyOn(service, 'getModel').mockReturnValue({
      modelId: 'openai/gpt-5.2',
      sdkPackage: '@ai-sdk/openai',
      model: {} as any,
      rawProvider: {},
    });

    const result = service.getEffectiveModelConfig(AUTO_SELECT_SMART_MODEL_ID);

    expect(result).toBeDefined();
    expect(result.modelId).toBe('openai/gpt-5.2');
    expect(result.sdkPackage).toBe('@ai-sdk/openai');
  });

  it('should return effective model config for AUTO_SELECT_SMART_MODEL_ID with custom model', () => {
    jest.spyOn(service, 'getAvailableModels').mockReturnValue([
      {
        modelId: 'custom/mistral',
        sdkPackage: '@ai-sdk/openai-compatible',
        model: {} as any,
        rawProvider: {},
      },
    ]);

    jest.spyOn(service, 'getModel').mockReturnValue({
      modelId: 'custom/mistral',
      sdkPackage: '@ai-sdk/openai-compatible',
      model: {} as any,
      rawProvider: {},
    });

    const result = service.getEffectiveModelConfig(AUTO_SELECT_SMART_MODEL_ID);

    expect(result).toBeDefined();
    expect(result.modelId).toBe('custom/mistral');
    expect(result.sdkPackage).toBe('@ai-sdk/openai-compatible');
    expect(result.label).toBe('custom/mistral');
    expect(result.inputCostPerMillionTokens).toBe(0);
    expect(result.outputCostPerMillionTokens).toBe(0);
  });

  it('should return effective model config for custom model', () => {
    jest.spyOn(service, 'getModel').mockReturnValue({
      modelId: 'custom/mistral',
      sdkPackage: '@ai-sdk/openai-compatible',
      model: {} as any,
      rawProvider: {},
    });

    const result = service.getEffectiveModelConfig('custom/mistral');

    expect(result).toBeDefined();
    expect(result.modelId).toBe('custom/mistral');
    expect(result.sdkPackage).toBe('@ai-sdk/openai-compatible');
    expect(result.label).toBe('custom/mistral');
    expect(result.inputCostPerMillionTokens).toBe(0);
    expect(result.outputCostPerMillionTokens).toBe(0);
  });

  it('should throw error for non-existent model', () => {
    jest.spyOn(service, 'getModel').mockReturnValue(undefined);

    expect(() => service.getEffectiveModelConfig('non-existent-model')).toThrow(
      'Model with ID non-existent-model not found',
    );
  });

  it('should find first available model from preferences list', () => {
    mockPreferencesService.getPreferences.mockReturnValue({
      defaultFastModels: [
        'openai/gpt-5-mini',
        'anthropic/claude-haiku-4-5-20251001',
        'google/gemini-3-flash-preview',
      ],
    });

    const getModelSpy = jest
      .spyOn(service, 'getModel')
      .mockImplementation((modelId: string) => {
        if (modelId === 'anthropic/claude-haiku-4-5-20251001') {
          return {
            modelId: 'anthropic/claude-haiku-4-5-20251001',
            sdkPackage: '@ai-sdk/anthropic',
            model: {} as any,
            rawProvider: {},
          };
        }

        return undefined;
      });

    const result = service.getDefaultSpeedModel();

    expect(result).toBeDefined();
    expect(result.modelId).toBe('anthropic/claude-haiku-4-5-20251001');
    expect(getModelSpy).toHaveBeenCalledWith('openai/gpt-5-mini');
    expect(getModelSpy).toHaveBeenCalledWith(
      'anthropic/claude-haiku-4-5-20251001',
    );
  });

  it('should fall back to any available model if none in list are available', () => {
    mockPreferencesService.getPreferences.mockReturnValue({
      defaultFastModels: ['model-a', 'model-b', 'model-c'],
    });

    jest.spyOn(service, 'getModel').mockReturnValue(undefined);
    jest.spyOn(service, 'getAvailableModels').mockReturnValue([
      {
        modelId: 'fallback-model',
        sdkPackage: '@ai-sdk/openai-compatible',
        model: {} as any,
        rawProvider: {},
      },
    ]);

    const result = service.getDefaultSpeedModel();

    expect(result).toBeDefined();
    expect(result.modelId).toBe('fallback-model');
  });

  describe('resolveAvailableModelId', () => {
    const buildServiceWithModels = async ({
      recommendedModelIds,
      defaultSmartModels = [],
      defaultFastModels = [],
    }: {
      recommendedModelIds: string[];
      defaultSmartModels?: string[];
      defaultFastModels?: string[];
    }) => {
      const providers = {
        openai: {
          npm: '@ai-sdk/openai',
          name: 'openai',
          apiKey: 'env-openai-key',
          models: [{ name: 'gpt-5.2' }, { name: 'gpt-4.1' }],
        },
        openrouter: {
          npm: '@ai-sdk/openai-compatible',
          name: 'openrouter',
          baseUrl: 'https://openrouter.ai/api/v1',
          apiKey: 'env-openrouter-key',
          models: [{ name: 'deepseek/deepseek-v4.1-flash-1214' }],
        },
      };

      const module: TestingModule = await Test.createTestingModule({
        providers: [
          AiModelRegistryService,
          {
            provide: TwentyConfigService,
            useValue: { get: jest.fn().mockReturnValue({}) },
          },
          {
            provide: ProviderConfigService,
            useValue: {
              getResolvedProviders: jest.fn().mockReturnValue(providers),
            },
          },
          {
            provide: SdkProviderFactoryService,
            useValue: {
              clearCache: jest.fn(),
              createProvider: jest.fn().mockReturnValue({
                createModel: jest.fn(),
                rawProvider: {},
              }),
            },
          },
          {
            provide: AiModelPreferencesService,
            useValue: {
              getPreferences: jest.fn().mockReturnValue({
                recommendedModels: recommendedModelIds,
                defaultSmartModels,
                defaultFastModels,
                disabledModels: [],
              }),
              getRecommendedModelIds: jest
                .fn()
                .mockReturnValue(new Set(recommendedModelIds)),
            },
          },
          {
            provide: ConfigGroupHashService,
            useValue: { computeHash: jest.fn().mockReturnValue('') },
          },
          {
            provide: AiProviderCredentialsService,
            useValue: {},
          },
        ],
      }).compile();

      return module.get<AiModelRegistryService>(AiModelRegistryService);
    };

    it('keeps the requested model when it is available in the workspace', async () => {
      const registryService = await buildServiceWithModels({
        recommendedModelIds: ['openai/gpt-5.2', 'openai/gpt-4.1'],
      });

      expect(
        registryService.resolveAvailableModelId('openai/gpt-5.2', {
          useRecommendedModels: true,
          enabledAiModelIds: [],
        }),
      ).toBe('openai/gpt-5.2');
    });

    it('falls back to another recommended model when the requested one is no longer recommended', async () => {
      const registryService = await buildServiceWithModels({
        recommendedModelIds: ['openai/gpt-5.2', 'openai/gpt-4.1'],
      });

      expect(
        registryService.resolveAvailableModelId(
          'openrouter/deepseek/deepseek-v4.1-flash-1017',
          {
            useRecommendedModels: true,
            enabledAiModelIds: [],
          },
        ),
      ).toBe('openai/gpt-5.2');
    });

    it('falls back to an enabled model when the workspace does not use recommended models', async () => {
      const registryService = await buildServiceWithModels({
        recommendedModelIds: ['openai/gpt-5.2'],
      });

      expect(
        registryService.resolveAvailableModelId('openai/gpt-5.2', {
          useRecommendedModels: false,
          enabledAiModelIds: ['openai/gpt-4.1'],
        }),
      ).toBe('openai/gpt-4.1');
    });

    it('throws when no fallback model is available', async () => {
      const registryService = await buildServiceWithModels({
        recommendedModelIds: [],
      });

      expect(() =>
        registryService.resolveAvailableModelId('openai/gpt-5.2', {
          useRecommendedModels: true,
          enabledAiModelIds: [],
        }),
      ).toThrow('The selected model is not available in this workspace.');
    });
  });

  describe('resolveOpenAiCompatibleProviderConfig', () => {
    const buildServiceWithProviders = async (
      providers: Record<string, unknown>,
      workspaceApiKey: string | null,
    ) => {
      const module: TestingModule = await Test.createTestingModule({
        providers: [
          AiModelRegistryService,
          {
            provide: TwentyConfigService,
            useValue: { get: jest.fn().mockReturnValue({}) },
          },
          {
            provide: ProviderConfigService,
            useValue: {
              getResolvedProviders: jest.fn().mockReturnValue(providers),
            },
          },
          {
            provide: SdkProviderFactoryService,
            useValue: {
              clearCache: jest.fn(),
              createProvider: jest.fn().mockReturnValue({
                createModel: jest.fn(),
                rawProvider: {},
                sdkPackage: '@ai-sdk/openai-compatible',
              }),
            },
          },
          {
            provide: AiModelPreferencesService,
            useValue: {
              getPreferences: jest.fn().mockReturnValue({}),
              getRecommendedModelIds: jest.fn().mockReturnValue(new Set()),
            },
          },
          {
            provide: ConfigGroupHashService,
            useValue: { computeHash: jest.fn().mockReturnValue('') },
          },
          {
            provide: AiProviderCredentialsService,
            useValue: {
              getApiKeyForWorkspace: jest
                .fn()
                .mockResolvedValue(workspaceApiKey),
            },
          },
        ],
      }).compile();

      return module.get<AiModelRegistryService>(AiModelRegistryService);
    };

    const openRouterProviders = {
      openrouter: {
        npm: '@ai-sdk/openai-compatible',
        name: 'openrouter',
        baseUrl: 'https://openrouter.ai/api/v1',
        apiKey: 'env-openrouter-key',
        supportsStructuredOutputs: true,
        models: [{ name: 'deepseek/deepseek-v4.1-flash-1214' }],
      },
    };

    it('resolves the provider key and base URL for the workspace model', async () => {
      const registryService = await buildServiceWithProviders(
        openRouterProviders,
        null,
      );

      const result =
        await registryService.resolveOpenAiCompatibleProviderConfig({
          modelId: 'openrouter/deepseek/deepseek-v4.1-flash-1214',
          workspaceId: 'workspace-1',
        });

      expect(result).toEqual({
        apiKey: 'env-openrouter-key',
        baseUrl: 'https://openrouter.ai/api/v1',
        model: 'deepseek/deepseek-v4.1-flash-1214',
        supportsStructuredOutputs: true,
        providerName: 'openrouter',
        registryModelId: 'openrouter/deepseek/deepseek-v4.1-flash-1214',
        keySource: 'platform',
      });
    });

    it('prefers the workspace credential over the environment key', async () => {
      const registryService = await buildServiceWithProviders(
        openRouterProviders,
        'workspace-openrouter-key',
      );

      const result =
        await registryService.resolveOpenAiCompatibleProviderConfig({
          modelId: 'openrouter/deepseek/deepseek-v4.1-flash-1214',
          workspaceId: 'workspace-1',
        });

      expect(result?.apiKey).toBe('workspace-openrouter-key');
    });

    it('returns null for a model served by a non OpenAI-compatible provider', async () => {
      const registryService = await buildServiceWithProviders(
        {
          anthropic: {
            npm: '@ai-sdk/anthropic',
            apiKey: 'env-anthropic-key',
            models: [{ name: 'claude-sonnet-4-5' }],
          },
        },
        null,
      );

      const result =
        await registryService.resolveOpenAiCompatibleProviderConfig({
          modelId: 'anthropic/claude-sonnet-4-5',
          workspaceId: 'workspace-1',
        });

      expect(result).toBeNull();
    });

    it('returns null when no key is available for the provider', async () => {
      const registryService = await buildServiceWithProviders(
        {
          openrouter: {
            ...openRouterProviders.openrouter,
            apiKey: undefined,
          },
        },
        null,
      );

      const result =
        await registryService.resolveOpenAiCompatibleProviderConfig({
          modelId: 'openrouter/deepseek/deepseek-v4.1-flash-1214',
          workspaceId: 'workspace-1',
        });

      expect(result).toBeNull();
    });
  });
});
