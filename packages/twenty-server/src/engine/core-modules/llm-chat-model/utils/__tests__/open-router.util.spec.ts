import {
  createOpenRouterClient,
  OPENROUTER_CHAT_MODEL,
  resolveOpenRouterModel,
} from 'src/engine/core-modules/llm-chat-model/utils/open-router.util';

describe('open-router util', () => {
  it.each([
    [undefined, OPENROUTER_CHAT_MODEL],
    ['', OPENROUTER_CHAT_MODEL],
    ['gpt-4o', OPENROUTER_CHAT_MODEL],
    ['openrouter/google/gemini-3', 'google/gemini-3'],
    ['google/gemini-3', 'google/gemini-3'],
  ])('should resolve %s to %s', (configured, expected) => {
    expect(resolveOpenRouterModel(configured)).toBe(expected);
  });

  it('should never send the OpenAI key to OpenRouter', () => {
    const originalEnv = process.env;

    process.env = { ...originalEnv, OPENAI_API_KEY: 'openai-key' };
    delete process.env.OPENROUTER_API_KEY;

    expect(createOpenRouterClient().apiKey).toBe('');

    process.env = originalEnv;
  });
});
