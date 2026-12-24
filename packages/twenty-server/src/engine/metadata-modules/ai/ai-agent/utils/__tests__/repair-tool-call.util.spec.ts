import { NoSuchToolError } from 'ai';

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
      inputSchema: () => null,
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
      inputSchema: () => null,
      error: new NoSuchToolError({ toolName: 'search_bright_data_people' }),
      model: {} as never,
    });

    expect(repaired).toBeNull();
  });

  it('does not rewrite a call whose input is not a JSON object', async () => {
    const repaired = await repairToolCall({
      toolCall: buildToolCall({ input: '"not-an-object"' }),
      tools,
      inputSchema: () => null,
      error: new NoSuchToolError({ toolName: 'search_bright_data_people' }),
      model: {} as never,
    });

    expect(repaired).toBeNull();
  });
});
