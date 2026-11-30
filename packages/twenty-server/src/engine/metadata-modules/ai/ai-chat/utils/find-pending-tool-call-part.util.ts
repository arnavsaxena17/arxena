import { getToolName, isToolUIPart } from 'ai';
import {
  PAUSING_TOOL_NAMES,
  type ExtendedUIMessagePart,
  type PendingWakeUpCondition,
} from 'twenty-shared/ai';
import { isPlainObject } from 'twenty-shared/utils';

export type PendingToolCallPart = {
  toolName: string;
  toolCallId: string;
  // Set only for a TIME wait, which resumes itself instead of waiting to be
  // answered
  resumeAt?: string;
};

const readResumeAt = (output: unknown): string | undefined => {
  if (!isPlainObject(output) || !isPlainObject(output.result)) {
    return undefined;
  }

  const wait = output.result.wait as PendingWakeUpCondition | undefined;

  return wait?.type === 'TIME' ? wait.resumeAt : undefined;
};

// A part the turn is suspended on. Several can be pending at once, since one
// step may call the same pausing tool more than once
export const findPendingToolCallParts = (
  parts: ExtendedUIMessagePart[],
): PendingToolCallPart[] =>
  parts.flatMap((part) => {
    if (!isToolUIPart(part) || !PAUSING_TOOL_NAMES.has(getToolName(part))) {
      return [];
    }

    const output = (part as { output?: unknown }).output;

    if (
      !isPlainObject(output) ||
      !isPlainObject(output.result) ||
      output.result.status !== 'pending'
    ) {
      return [];
    }

    return [
      {
        toolName: getToolName(part),
        toolCallId: part.toolCallId,
        resumeAt: readResumeAt(output),
      },
    ];
  });

export const findPendingToolCallPart = (
  parts: ExtendedUIMessagePart[],
): PendingToolCallPart | undefined => findPendingToolCallParts(parts)[0];
