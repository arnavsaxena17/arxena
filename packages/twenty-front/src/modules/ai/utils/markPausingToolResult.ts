import { isToolUIPart } from 'ai';
import {
  type ExtendedUIMessage,
  type ExtendedUIMessagePart,
} from 'twenty-shared/ai';
import { isDefined } from 'twenty-shared/utils';

// Optimistically rewrites a pending part's result so its card leaves the
// composer before the server confirms the answer
export const markPausingToolResult = (
  messages: ExtendedUIMessage[],
  messageId: string,
  toolCallId: string,
  resultPatch: Record<string, unknown>,
): ExtendedUIMessage[] =>
  messages.map((message) => {
    if (message.id !== messageId) {
      return message;
    }

    return {
      ...message,
      parts: message.parts.map((part) => {
        if (!isToolUIPart(part) || part.toolCallId !== toolCallId) {
          return part;
        }

        const previousOutput = isDefined(part.output)
          ? (part.output as Record<string, unknown>)
          : {};
        const previousResult = isDefined(previousOutput.result)
          ? (previousOutput.result as Record<string, unknown>)
          : {};

        return {
          ...part,
          output: {
            ...previousOutput,
            result: { ...previousResult, ...resultPatch },
          },
        } as ExtendedUIMessagePart;
      }),
    };
  });
