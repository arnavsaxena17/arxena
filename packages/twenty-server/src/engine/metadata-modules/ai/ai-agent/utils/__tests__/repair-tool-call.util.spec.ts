import { generateText, NoSuchToolError, type ToolSet } from 'ai';
import { MockLanguageModelV3 } from 'ai/test';
import { z } from 'zod';

import { createAskQuestionTool } from 'src/engine/metadata-modules/ai/ai-agent-execution/pausing-tools/ask-question.pausing-tool';
import { repairToolCall } from 'src/engine/metadata-modules/ai/ai-agent/utils/repair-tool-call.util';

const buildToolCall = (overrides: Record<string, unknown> = {}) => ({
  type: 'tool-call' as const,
  toolCallId: 'call_1',
  toolName: 'search_bright_data_people',
  input: JSON.stringify({ source: 'bright-data', entity: 'people' }),
  ...overrides,
});

const tools = {
  execute_tool: { inputSchema: {} },
  learn_tools: { inputSchema: {} },
};

describe('repairToolCall', () => {
  it('rewrites a direct call to a non-active tool into execute_tool', async () => {
    const repaired = await repairToolCall({
      toolCall: buildToolCall(),
      tools,
      inputSchema: () => ({}),
      error: new NoSuchToolError({
        toolName: 'search_bright_data_people',
        availableTools: ['execute_tool', 'learn_tools'],
      }),
      model: {} as never,
    });

    expect(repaired).toEqual({
      type: 'tool-call',
      toolCallId: 'call_1',
      toolName: 'execute_tool',
      input: JSON.stringify({
        toolName: 'search_bright_data_people',
        arguments: { source: 'bright-data', entity: 'people' },
      }),
    });
  });

  it('leaves the call unrepaired when execute_tool is not in the tool set', async () => {
    const repaired = await repairToolCall({
      toolCall: buildToolCall(),
      tools: { learn_tools: { inputSchema: {} } },
      inputSchema: () => ({}),
      error: new NoSuchToolError({ toolName: 'search_bright_data_people' }),
      model: {} as never,
    });

    expect(repaired).toBeNull();
  });

  it('does not rewrite a call whose input is not a JSON object', async () => {
    const repaired = await repairToolCall({
      toolCall: buildToolCall({ input: '"not-an-object"' }),
      tools,
      inputSchema: () => ({}),
      error: new NoSuchToolError({ toolName: 'search_bright_data_people' }),
      model: {} as never,
    });

    expect(repaired).toBeNull();
  });
});

// Runs the real SDK, so the way it hands the schema to the repair is covered
describe('repairToolCall inside the AI SDK', () => {
  const usage = {
    inputTokens: { total: 1, noCache: 1, cacheRead: 0, cacheWrite: 0 },
    outputTokens: { total: 1, text: 1, reasoning: 0 },
  };

  const callTool = async (tools: ToolSet, toolName: string, input: string) => {
    const repairModel = new MockLanguageModelV3({
      doGenerate: {
        content: [{ type: 'text', text: JSON.stringify({ count: 3 }) }],
        finishReason: { unified: 'stop', raw: 'stop' },
        usage,
        warnings: [],
      },
    });
    const { toolCalls } = await generateText({
      model: new MockLanguageModelV3({
        doGenerate: {
          content: [
            { type: 'tool-call', toolCallId: 'call_1', toolName, input },
          ],
          finishReason: { unified: 'tool-calls', raw: 'tool_calls' },
          usage,
          warnings: [],
        },
      }),
      tools,
      prompt: 'go',
      experimental_repairToolCall: (options) =>
        repairToolCall({ ...options, model: repairModel }),
    });

    return { toolCall: toolCalls[0], repairModel };
  };

  it('recovers a question that ran into its options without a model call', async () => {
    const options = [{ label: 'Start sourcing' }, { label: 'Not yet' }];
    const question = 'She sent the JD, for "Group HR Head".\nStart sourcing?';
    const { toolCall, repairModel } = await callTool(
      { ask_question: createAskQuestionTool() },
      'ask_question',
      JSON.stringify({
        header: 'Start?',
        options: `${JSON.stringify(options)}, "question": ${JSON.stringify(question)}}`,
        allowFreeText: true,
      }),
    );

    expect(toolCall.invalid).toBeFalsy();
    expect(toolCall.input).toEqual({
      header: 'Start?',
      options,
      question,
      allowFreeText: true,
    });
    expect(repairModel.doGenerateCalls).toHaveLength(0);
  });

  it('accepts options written as plain text JSON', async () => {
    const options = [{ label: 'Yes' }, { label: 'No' }];
    const { toolCall } = await callTool(
      { ask_question: createAskQuestionTool() },
      'ask_question',
      JSON.stringify({
        header: 'h',
        question: 'q',
        options: JSON.stringify(options),
      }),
    );

    expect(toolCall.input).toEqual({ header: 'h', question: 'q', options });
  });

  it('asks the model to repair any other invalid input', async () => {
    const { toolCall, repairModel } = await callTool(
      { count_things: { inputSchema: z.object({ count: z.number() }) } },
      'count_things',
      JSON.stringify({ count: 'three' }),
    );

    expect(repairModel.doGenerateCalls).toHaveLength(1);
    expect(toolCall.input).toEqual({ count: 3 });
  });
});
