export const DEFAULT_FILTER_MODEL = 'deepseek/deepseek-v4.1-flash-1214';
export const WEB_SEARCH_FILTER_MODEL = 'deepseekwebsearch';

// The main models of the server's ai-providers.json. AI filters run on
// OpenRouter, so each value is an OpenRouter id, which can differ from the id
// in the inventory (claude-haiku-4.5, not claude-haiku-4-5).
export const AVAILABLE_MODELS = [
  { label: 'Decisions (decision model)', value: 'decisions' },
  { label: 'DeepSeek V4.1 Flash', value: DEFAULT_FILTER_MODEL },
  { label: 'DeepSeek V4.1 Flash + web search', value: WEB_SEARCH_FILTER_MODEL },
  { label: 'DeepSeek V4 Flash', value: 'deepseek/deepseek-v4-flash-0731' },
  { label: 'Claude Opus 5', value: 'anthropic/claude-opus-5' },
  { label: 'Claude Sonnet 5', value: 'anthropic/claude-sonnet-5' },
  { label: 'Claude Haiku 4.5', value: 'anthropic/claude-haiku-4.5' },
  { label: 'GPT-6.3 Astra', value: 'openai/gpt-6.3-astra' },
  { label: 'GPT-6 Luna', value: 'openai/gpt-6-luna' },
  { label: 'GPT-5.6 Terra', value: 'openai/gpt-5.6-terra' },
  { label: 'Gemini 3.5 Flash', value: 'google/gemini-3.5-flash' },
  { label: 'Gemini 3.5 Flash Lite', value: 'google/gemini-3.5-flash-lite' },
  { label: 'Grok 4.5', value: 'x-ai/grok-4.5' },
];

export const FIELD_TYPES = [
  { value: 'text', label: 'Text' },
  { value: 'number', label: 'Number' },
  { value: 'boolean', label: 'Boolean' },
  { value: 'enum', label: 'Enum' },
] as const;

export const DEFAULT_FIELD = {
  name: '',
  type: 'text' as const,
  description: '',
  enumValues: [],
  required: false,
};

export const DEFAULT_ENRICHMENT = {
  modelName: '',
  prompt: '',
  fields: [],
  filterDescription: '',
  selectedMetadataFields: [],
  selectedModel: DEFAULT_FILTER_MODEL,
  bestOf: 1,
  includeResume: false,
};

/** Marker persisted in selectedMetadataFields when includeResume is enabled. */
export const RESUME_METADATA_FIELD = 'resume';
