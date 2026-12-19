import { type ModelMessage, type ToolResultPart } from 'ai';

// A saved subagent run is replayed on every resume, so its history is kept to
// what the subagent needs to pick the job back up: what it called, what came
// back (clipped) and what it concluded. Reasoning is dropped, as in the main
// chat's history compaction.
export const SUBAGENT_TOOL_OUTPUT_MAX_CHARS = 4_000;
export const SUBAGENT_RUN_MAX_CHARS = 400_000;
const SUBAGENT_TOOL_OUTPUT_FLOOR_CHARS = 300;

const clip = (value: string, maxChars: number): string =>
  value.length > maxChars
    ? `${value.slice(0, maxChars)}… [trimmed from ${value.length} chars]`
    : value;

const compactToolOutput = (
  output: ToolResultPart['output'],
  maxChars: number,
): ToolResultPart['output'] => {
  switch (output.type) {
    case 'text':
    case 'error-text':
      return { ...output, value: clip(output.value, maxChars) };
    case 'json':
    case 'error-json': {
      const serialized = JSON.stringify(output.value);

      return serialized.length > maxChars
        ? {
            type: output.type === 'json' ? 'text' : 'error-text',
            value: clip(serialized, maxChars),
          }
        : output;
    }
    case 'content':
      // Screenshots and other media are not replayed; the subagent can take a
      // fresh screenshot if it needs the screen again.
      return {
        type: 'text',
        value: clip(
          output.value
            .map((part) =>
              part.type === 'text' ? part.text : `[${part.type} omitted]`,
            )
            .join('\n'),
          maxChars,
        ),
      };
    default:
      return output;
  }
};

const compactMessage = (
  message: ModelMessage,
  toolOutputMaxChars: number,
): ModelMessage | undefined => {
  if (message.role === 'assistant' && Array.isArray(message.content)) {
    const content = message.content.filter((part) => part.type !== 'reasoning');

    return content.length > 0 ? { ...message, content } : undefined;
  }

  if (message.role === 'tool') {
    return {
      ...message,
      content: message.content.map((part) =>
        part.type === 'tool-result'
          ? {
              ...part,
              output: compactToolOutput(part.output, toolOutputMaxChars),
            }
          : part,
      ),
    };
  }

  return message;
};

const compactAll = (
  messages: ModelMessage[],
  toolOutputMaxChars: number,
): ModelMessage[] =>
  messages
    .map((message) => compactMessage(message, toolOutputMaxChars))
    .filter((message): message is ModelMessage => message !== undefined);

export const compactSubagentMessages = (
  messages: ModelMessage[],
): ModelMessage[] => {
  let toolOutputMaxChars = SUBAGENT_TOOL_OUTPUT_MAX_CHARS;
  let compacted = compactAll(messages, toolOutputMaxChars);

  // A long run is shrunk by clipping every tool output harder, never by
  // dropping messages: a tool call without its result breaks the replay.
  while (
    JSON.stringify(compacted).length > SUBAGENT_RUN_MAX_CHARS &&
    toolOutputMaxChars > SUBAGENT_TOOL_OUTPUT_FLOOR_CHARS
  ) {
    toolOutputMaxChars = Math.max(
      SUBAGENT_TOOL_OUTPUT_FLOOR_CHARS,
      Math.floor(toolOutputMaxChars / 2),
    );
    compacted = compactAll(messages, toolOutputMaxChars);
  }

  return compacted;
};
