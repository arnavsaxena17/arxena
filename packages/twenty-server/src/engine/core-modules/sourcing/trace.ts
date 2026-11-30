import { type ModelMessage } from 'ai';

export type TraceEvent =
  | {
      type: 'context-before-call';
      runId: string;
      stepNumber: number;
      toolCallsSoFar: number;
      messages: ModelMessage[];
      approxTokens: number;
      at: string;
    }
  | {
      type: 'model-step';
      runId: string;
      stepNumber: number;
      reasoning: string | null;
      text: string | null;
      toolCalls: { toolCallId: string; toolName: string; input: unknown }[];
      toolResults: { toolCallId: string; toolName: string; output: unknown }[];
      finishReason: string;
      usage: unknown;
      at: string;
    }
  | {
      type: 'run-finished';
      runId: string;
      totalToolCalls: number;
      finalText: string;
      at: string;
    };

export const approxTokens = (messages: ModelMessage[]) =>
  Math.round(JSON.stringify(messages).length / 4);

const line = (char: string) => char.repeat(78);

const indent = (text: string) =>
  text
    .split('\n')
    .map(
      (textLine) =>
        `        ${textLine.length > 400 ? `${textLine.slice(0, 400)}…` : textLine}`,
    )
    .join('\n');

// Renders a ModelMessage[] the way the model actually receives it, trimmed
// enough to stay readable in a log line.
export const renderContext = (messages: ModelMessage[]): string => {
  const out: string[] = [];

  messages.forEach((message, index) => {
    out.push(`  [${index}] ${message.role.toUpperCase()}`);

    if (typeof message.content === 'string') {
      out.push(indent(message.content));

      return;
    }

    for (const part of message.content) {
      if (part.type === 'text') {
        out.push(indent(`(text) ${part.text}`));
      } else if (part.type === 'reasoning') {
        out.push(indent(`(reasoning) ${part.text}`));
      } else if (part.type === 'tool-call') {
        out.push(
          indent(
            `(tool-call ${part.toolCallId}) ${part.toolName}(${JSON.stringify(part.input)})`,
          ),
        );
      } else if (part.type === 'tool-result') {
        out.push(
          indent(
            `(tool-result ${part.toolCallId}) ${part.toolName} -> ${JSON.stringify(part.output)}`,
          ),
        );
      } else {
        out.push(indent(`(${part.type})`));
      }
    }
  });

  return out.join('\n');
};

export const renderTraceEvent = (event: TraceEvent): string => {
  const chunks: string[] = [];

  if (event.type === 'context-before-call') {
    chunks.push(line('='));
    chunks.push(
      `CONTEXT THE AGENT SEES — turn ${event.stepNumber + 1} (tool calls done so far: ${event.toolCallsSoFar})`,
    );
    chunks.push(
      `run ${event.runId} | ${event.messages.length} messages | ~${event.approxTokens} tokens`,
    );
    chunks.push(line('='));
    chunks.push(renderContext(event.messages));
  }

  if (event.type === 'model-step') {
    chunks.push(line('-'));
    chunks.push(
      `MODEL OUTPUT — turn ${event.stepNumber + 1}   finish: ${event.finishReason}`,
    );
    chunks.push(line('-'));

    if (event.reasoning) {
      chunks.push('  REASONING:');
      chunks.push(indent(event.reasoning));
    }

    if (event.text) {
      chunks.push('  TEXT:');
      chunks.push(indent(event.text));
    }

    for (const call of event.toolCalls) {
      chunks.push(
        `  >> TOOL CALL ${call.toolName}(${JSON.stringify(call.input)})`,
      );
    }

    for (const result of event.toolResults) {
      chunks.push(
        `  << TOOL RESULT ${result.toolName} -> ${JSON.stringify(result.output)}`,
      );
    }

    chunks.push(`  usage: ${JSON.stringify(event.usage)}`);
  }

  if (event.type === 'run-finished') {
    chunks.push(line('='));
    chunks.push(`RUN FINISHED — ${event.totalToolCalls} tool calls total`);
    chunks.push(`final text: ${event.finalText}`);
    chunks.push(line('='));
  }

  return chunks.join('\n');
};
