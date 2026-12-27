import OpenAI from 'openai';

export const OPENROUTER_BASE_URL = 'https://openrouter.ai/api/v1';

// Default chat model for every product LLM call that has no model of its own
export const OPENROUTER_CHAT_MODEL = 'deepseek/deepseek-v4.1-flash-1214';

// Spread into a chat call that must answer from live web results. OpenRouter
// runs the search inside the call. Left to choose, DeepSeek often answers
// without searching, so the search is forced; forcing it also makes the model
// search again and again, so the paid searches and tool calls are capped.
export const OPENROUTER_WEB_SEARCH = {
  tools: [
    {
      type: 'openrouter:web_search',
      parameters: { max_results: 8, max_uses: 1 },
    },
  ],
  tool_choice: 'required',
  max_tool_calls: 2,
} as unknown as Pick<
  OpenAI.Chat.ChatCompletionCreateParamsNonStreaming,
  'tools' | 'tool_choice'
>;

// The model option that asks for live web results. It runs on
// OPENROUTER_CHAT_MODEL with a web search
export const WEB_SEARCH_MODEL_OPTION = 'deepseekwebsearch';

// Matches by name, so options saved under an older search model still search
export const isWebSearchModel = (model: string): boolean =>
  /search|web/i.test(model);

export const createOpenRouterClient = (): OpenAI =>
  new OpenAI({
    // The SDK reads OPENAI_API_KEY when apiKey is undefined, which would send
    // the OpenAI key to OpenRouter. An empty key fails with a clear 401.
    apiKey: process.env.OPENROUTER_API_KEY?.trim() ?? '',
    baseURL: OPENROUTER_BASE_URL,
  });

// OpenRouter ids are vendor/model. A bare id (gpt-4o, gpt4o) is an old OpenAI
// setting and runs on the default model instead.
export const resolveOpenRouterModel = (configured?: string | null): string => {
  const model = (configured ?? '').trim().replace(/^openrouter\//, '');

  return model.includes('/') ? model : OPENROUTER_CHAT_MODEL;
};

export const countOpenRouterWebSearches = (usage: unknown): number =>
  (
    usage as {
      server_tool_use_details?: { web_search_requests?: number } | null;
    } | null
  )?.server_tool_use_details?.web_search_requests ?? 0;
