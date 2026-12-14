import { buildChatCompletionReasoningParams } from 'src/engine/core-modules/arx-chat/utils/chat-completion-reasoning.util';

describe('buildChatCompletionReasoningParams', () => {
  it('should exclude reasoning and pin the provider on OpenRouter', () => {
    // Without exclude, an upstream that ignores the flag returns the model's
    // thinking in `content`, which the candidate chat then sends verbatim
    expect(buildChatCompletionReasoningParams('openrouter')).toEqual({
      reasoning: { exclude: true },
      provider: { require_parameters: true },
    });
  });

  it('should send nothing for providers that do not take these fields', () => {
    expect(buildChatCompletionReasoningParams('openai')).toEqual({});
    expect(buildChatCompletionReasoningParams(undefined)).toEqual({});
  });
});
