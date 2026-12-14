import { z } from 'zod';

import { toOpenAiJsonSchemaResponseFormat } from 'src/engine/core-modules/llm-chat-model/utils/to-openai-json-schema-format.util';

// Providers that do not accept response_format.json_schema still accept
// json_object, so the call keeps returning JSON instead of failing.
export const toChatCompletionResponseFormat = (
  schema: z.ZodType,
  name: string,
  supportsStructuredOutputs: boolean,
) =>
  supportsStructuredOutputs
    ? toOpenAiJsonSchemaResponseFormat(schema, name)
    : { type: 'json_object' as const };
