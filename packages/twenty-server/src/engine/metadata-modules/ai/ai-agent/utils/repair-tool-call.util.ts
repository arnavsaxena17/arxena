import {
  type LanguageModel,
  type LanguageModelUsage,
  NoSuchToolError,
  Output,
  type StepResult,
  type ToolSet,
  asSchema,
  generateText,
  jsonSchema,
} from 'ai';

import { EXECUTE_TOOL_TOOL_NAME } from 'src/engine/core-modules/tool-provider/tools/execute-tool.tool';
import { UsageOperationType } from 'src/engine/core-modules/usage/enums/usage-operation-type.enum';
import { AiBillingService } from 'src/engine/metadata-modules/ai/ai-billing/services/ai-billing.service';
import { extractCacheCreationTokensFromSteps } from 'src/engine/metadata-modules/ai/ai-billing/utils/extract-cache-creation-tokens.util';
import { unnestStringifiedArguments } from 'src/engine/metadata-modules/ai/ai-agent/utils/unnest-stringified-arguments.util';
import { AI_TELEMETRY_CONFIG } from 'src/engine/metadata-modules/ai/ai-models/constants/ai-telemetry.const';

type JsonSchema = Parameters<typeof jsonSchema>[0];

// The turn waits for the repair, so it may not hang on a slow model
const REPAIR_TIMEOUT_MS = 30_000;

type ToolCall = {
  type: 'tool-call';
  toolCallId: string;
  toolName: string;
  input: string;
};

type RepairToolCallBillingContext = {
  aiBillingService: AiBillingService;
  modelId: string;
  workspaceId: string;
  userWorkspaceId: string | null;
  operationType: UsageOperationType;
};

// The model is told to run every non-native tool through execute_tool, but it
// sometimes calls one by name. The SDK raises NoSuchToolError for that, and an
// unhandled one aborts the stream. Wrapping the call in execute_tool turns it
// into the call the model meant to make.
const rewriteDirectCallToExecuteTool = ({
  toolCall,
  tools,
}: {
  toolCall: ToolCall;
  tools: Record<string, unknown>;
}): ToolCall | null => {
  if (!(EXECUTE_TOOL_TOOL_NAME in tools)) {
    return null;
  }

  if (toolCall.toolName === EXECUTE_TOOL_TOOL_NAME) {
    return null;
  }

  let args: unknown;

  try {
    args = JSON.parse(toolCall.input);
  } catch {
    return null;
  }

  if (args === null || typeof args !== 'object' || Array.isArray(args)) {
    return null;
  }

  return {
    type: 'tool-call',
    toolCallId: toolCall.toolCallId,
    toolName: EXECUTE_TOOL_TOOL_NAME,
    input: JSON.stringify({
      toolName: toolCall.toolName,
      arguments: args,
    }),
  };
};

export const repairToolCall = async ({
  toolCall,
  tools,
  inputSchema,
  error,
  model,
  billingContext,
}: {
  toolCall: ToolCall;
  tools: Record<string, unknown>;
  // The SDK hands this over as a promise
  inputSchema: (toolCall: {
    toolName: string;
  }) => JsonSchema | PromiseLike<JsonSchema>;
  error: Error;
  model: LanguageModel;
  billingContext?: RepairToolCallBillingContext;
}): Promise<ToolCall | null> => {
  // A tool the model called directly but that is only reachable through
  // execute_tool. Rewriting the call keeps the turn alive: returning null here
  // fails the whole stream, which loses every step already taken.
  if (NoSuchToolError.isInstance(error)) {
    return rewriteDirectCallToExecuteTool({ toolCall, tools });
  }

  const tool = tools[toolCall.toolName];

  if (!tool || typeof tool !== 'object' || !('inputSchema' in tool)) {
    return null;
  }

  const unnestedInput = unnestStringifiedArguments(toolCall.input);

  if (unnestedInput) {
    const validation = await asSchema(
      tool.inputSchema as Parameters<typeof asSchema>[0],
    ).validate?.(JSON.parse(unnestedInput));

    if (validation?.success) {
      return { ...toolCall, input: unnestedInput };
    }
  }

  let usage: LanguageModelUsage | undefined;
  let steps: StepResult<ToolSet>[] | undefined;

  try {
    const schema = await inputSchema(toolCall);
    const result = await generateText({
      model,
      abortSignal: AbortSignal.timeout(REPAIR_TIMEOUT_MS),
      output: Output.object({ schema: jsonSchema(schema) }),
      prompt: [
        `The AI model attempted to call the tool "${toolCall.toolName}" with invalid input.`,
        ``,
        `Input provided:`,
        JSON.stringify(toolCall.input, null, 2),
        ``,
        `Error encountered:`,
        error.message,
        ``,
        `Please fix the input to exactly match the required schema.`,
        `Pay special attention to:`,
        `- Enum values must match exactly (e.g., "DescNullsLast" not "desc")`,
        `- Object structures must match the schema shape`,
        `- Array items must follow the specified format`,
      ].join('\n'),
      experimental_telemetry: AI_TELEMETRY_CONFIG,
    });

    usage = result.usage;
    steps = result.steps;

    const repairedInput = result.output;

    if (repairedInput == null) {
      return null;
    }

    return {
      type: 'tool-call',
      toolCallId: toolCall.toolCallId,
      toolName: toolCall.toolName,
      input: JSON.stringify(repairedInput),
    };
  } catch {
    // If repair fails, return null to let the error propagate
    return null;
  } finally {
    if (billingContext && usage) {
      const cacheCreationTokens = steps
        ? extractCacheCreationTokensFromSteps(steps)
        : 0;

      void billingContext.aiBillingService.calculateAndBillUsage(
        billingContext.modelId,
        { usage, cacheCreationTokens },
        billingContext.workspaceId,
        billingContext.operationType,
        null,
        billingContext.userWorkspaceId,
      );
    }
  }
};
