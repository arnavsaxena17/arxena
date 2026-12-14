// OpenRouter returns a reasoning model's thinking in the same `content` field
// when the upstream provider does not support `reasoning.exclude`. The
// candidate chat then sends that thinking to the candidate, so the model's
// deliberation ("Let me look at the context... I'll respond asking them to
// confirm") arrives ahead of the actual message.
//
// `reasoning.exclude` keeps the thinking out of the response while the model
// still reasons, and `provider.require_parameters` stops OpenRouter routing to
// an upstream that would ignore the flag.
export type ChatCompletionReasoningParams = {
  reasoning?: { exclude: true };
  provider?: { require_parameters: true };
};

export const buildChatCompletionReasoningParams = (
  providerName?: string | null,
): ChatCompletionReasoningParams => {
  if (providerName !== 'openrouter') {
    return {};
  }

  return {
    reasoning: { exclude: true },
    provider: { require_parameters: true },
  };
};
