// TODO: derive default model preferences dynamically from the catalog
// instead of hardcoding model IDs that become stale as models evolve
import { type AiModelPreferences } from 'src/engine/metadata-modules/ai/ai-models/types/ai-model-preferences.type';

export const DEFAULT_FAST_MODELS = [
  'openai/gpt-5-mini',
  'anthropic/claude-haiku-4-5-20251001',
  'google/gemini-3-flash-preview',
  'xai/grok-4-1-fast',
  'mistral/mistral-large-latest',
];

export const DEFAULT_SMART_MODELS = [
  // Vision + text, so the computer tool's screenshots reach the model
  'openrouter/deepseek/deepseek-v4.1-flash-1017',
  'openai/gpt-5.2',
  'anthropic/claude-sonnet-4-6',
  'google/gemini-3.1-pro-preview',
  'xai/grok-4',
  'mistral/mistral-large-latest',
];

export const DEFAULT_RECOMMENDED_MODELS = [
  'openai/gpt-5.2',
  'openai/gpt-4.1',
  'openai/gpt-6-luna',
  'anthropic/claude-opus-4-6',
  'anthropic/claude-sonnet-4-6',
  'google/gemini-3.1-pro-preview',
  'xai/grok-4',
  'openrouter/deepseek/deepseek-v4.1-flash',
  'openrouter/deepseek/deepseek-v4.1-flash-1017',
  'openrouter/deepseek/deepseek-v4-flash-vision-exp',
  'openrouter/deepseek/deepseek-v4-flash-0731',
];

export const DEFAULT_DISABLED_MODELS: string[] = [];

export const DEFAULT_MODEL_PREFERENCES: AiModelPreferences = {
  disabledModels: [],
  recommendedModels: DEFAULT_RECOMMENDED_MODELS,
  defaultFastModels: DEFAULT_FAST_MODELS,
  defaultSmartModels: DEFAULT_SMART_MODELS,
};
