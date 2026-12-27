import type OpenAI from 'openai';

import { type MeteredLlmService } from 'src/engine/core-modules/metered-llm/metered-llm.service';
import {
  type MeteredChatClient,
  type MeteringContext,
} from 'src/engine/core-modules/metered-llm/types/metered-llm.types';

export const toPassthroughChatClient = (client: OpenAI): MeteredChatClient => ({
  complete: (params, options) =>
    client.chat.completions.create(params, options),
  stream: (params, options) =>
    client.chat.completions.create({ ...params, stream: true }, options),
});

// Makes the calls without billing them, for specs of the services that use the
// metered service. `invoke` stands in for the JSON chat model.
export const buildPassthroughMeteredLlm = (invoke?: jest.Mock) =>
  ({
    createChatClient: jest.fn((_context: MeteringContext, client: OpenAI) =>
      toPassthroughChatClient(client),
    ),
    openAiChatCompletion: jest.fn(
      (
        _context: MeteringContext,
        client: OpenAI,
        params: OpenAI.Chat.ChatCompletionCreateParamsNonStreaming,
      ) => client.chat.completions.create(params),
    ),
    invokeJsonChatModel: jest.fn((_context: MeteringContext, input: unknown) =>
      invoke?.(input),
    ),
    evaluateDecision: jest.fn(
      (
        _context: MeteringContext,
        decisionsService: { evaluate: (request: unknown) => unknown },
        request: unknown,
      ) => decisionsService.evaluate(request),
    ),
  }) as unknown as MeteredLlmService;
