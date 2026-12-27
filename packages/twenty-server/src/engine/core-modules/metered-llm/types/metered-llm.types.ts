/* @license Enterprise */

import type OpenAI from 'openai';

import { type BillingFeature } from 'src/engine/core-modules/billing/constants/billing-feature-policy.constant';

// Who a metered call is charged to and which feature it counts as
export type MeteringContext = {
  workspaceId: string;
  feature: BillingFeature;
  userWorkspaceId?: string | null;
  resourceId?: string | null;
  // 'workspace' when the call runs on the customer's own provider key. They pay
  // the provider directly, so it is recorded but not charged in credits.
  keySource?: 'platform' | 'workspace';
  // Where the price is listed, for a model whose provider is not openai or
  // openrouter
  registryModelId?: string;
};

// Chat completions already tied to the workspace that pays for them
export type MeteredChatClient = {
  complete: (
    params: OpenAI.Chat.ChatCompletionCreateParamsNonStreaming,
    options?: OpenAI.RequestOptions,
  ) => Promise<OpenAI.Chat.ChatCompletion>;
  stream: (
    params: Omit<
      OpenAI.Chat.ChatCompletionCreateParamsStreaming,
      'stream' | 'stream_options'
    >,
    options?: OpenAI.RequestOptions,
  ) => Promise<AsyncIterable<OpenAI.Chat.ChatCompletionChunk>>;
};
