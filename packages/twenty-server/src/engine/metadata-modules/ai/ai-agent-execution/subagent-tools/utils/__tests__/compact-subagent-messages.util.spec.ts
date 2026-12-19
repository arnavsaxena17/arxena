import { type ModelMessage } from 'ai';

import {
  SUBAGENT_RUN_MAX_CHARS,
  SUBAGENT_TOOL_OUTPUT_MAX_CHARS,
  compactSubagentMessages,
} from 'src/engine/metadata-modules/ai/ai-agent-execution/subagent-tools/utils/compact-subagent-messages.util';

const toolResult = (output: unknown, toolCallId = 'call-1'): ModelMessage =>
  ({
    role: 'tool',
    content: [
      { type: 'tool-result', toolCallId, toolName: 'computer', output },
    ],
  }) as ModelMessage;

describe('compactSubagentMessages', () => {
  it('should drop reasoning and keep the rest of an assistant message', () => {
    const [message] = compactSubagentMessages([
      {
        role: 'assistant',
        content: [
          { type: 'reasoning', text: 'thinking out loud' },
          { type: 'text', text: 'Found 12' },
        ],
      },
    ]);

    expect(message).toEqual({
      role: 'assistant',
      content: [{ type: 'text', text: 'Found 12' }],
    });
  });

  it('should remove an assistant message that held only reasoning', () => {
    expect(
      compactSubagentMessages([
        {
          role: 'assistant',
          content: [{ type: 'reasoning', text: 'hmm' }],
        },
      ]),
    ).toEqual([]);
  });

  it('should clip a long json tool output into text', () => {
    const [message] = compactSubagentMessages([
      toolResult({
        type: 'json',
        value: { text: 'x'.repeat(SUBAGENT_TOOL_OUTPUT_MAX_CHARS * 2) },
      }),
    ]);
    const output = (
      message.content as Array<{ output: { type: string; value: string } }>
    )[0].output;

    expect(output.type).toBe('text');
    expect(output.value).toContain('[trimmed from');
    expect(output.value.length).toBeLessThan(
      SUBAGENT_TOOL_OUTPUT_MAX_CHARS + 50,
    );
  });

  it('should keep a short json tool output as it is', () => {
    const output = { type: 'json', value: { ok: true } };
    const [message] = compactSubagentMessages([toolResult(output)]);

    expect((message.content as Array<{ output: unknown }>)[0].output).toEqual(
      output,
    );
  });

  it('should replace screenshots with a placeholder', () => {
    const [message] = compactSubagentMessages([
      toolResult({
        type: 'content',
        value: [
          { type: 'text', text: 'Resdex results' },
          { type: 'image-data', data: 'BASE64', mediaType: 'image/png' },
        ],
      }),
    ]);

    expect((message.content as Array<{ output: unknown }>)[0].output).toEqual({
      type: 'text',
      value: 'Resdex results\n[image-data omitted]',
    });
  });

  it('should shrink a long run under the cap without dropping any message', () => {
    const messages = Array.from({ length: 200 }, (_, index) =>
      toolResult(
        { type: 'text', value: 'y'.repeat(SUBAGENT_TOOL_OUTPUT_MAX_CHARS) },
        `call-${index}`,
      ),
    );

    const compacted = compactSubagentMessages(messages);

    expect(compacted).toHaveLength(200);
    expect(JSON.stringify(compacted).length).toBeLessThanOrEqual(
      SUBAGENT_RUN_MAX_CHARS,
    );
  });
});
