import { isToolUIPart } from 'ai';
import {
  type ExtendedUIMessagePart,
  isPausingToolPart,
} from 'twenty-shared/ai';

import { type AssistantMessageRenderItem } from '@/ai/utils/assistantMessageRenderItem';
import { getProjectHandoverResult } from '@/ai/utils/getProjectHandoverResult';
import { isCodeInterpreterToolPart } from '@/ai/utils/isCodeInterpreterToolPart';
import { isThinkingStepPart } from '@/ai/utils/isThinkingStepPart';
import { type ThinkingStepPart } from '@/ai/utils/thinkingStepPart';

export const groupContiguousThinkingStepParts = (
  parts: ExtendedUIMessagePart[],
): AssistantMessageRenderItem[] => {
  const renderItems: AssistantMessageRenderItem[] = [];
  let currentThinkingParts: ThinkingStepPart[] = [];

  const flushThinkingParts = () => {
    if (currentThinkingParts.length > 0) {
      renderItems.push({
        type: 'thinking-steps',
        parts: currentThinkingParts,
      });
      currentThinkingParts = [];
    }
  };

  for (const part of parts) {
    if (part.type === 'step-start') {
      continue;
    }

    // Keep pausing tools, code_interpreter and the project handover out of the
    // JsonTree thinking group so their dedicated UIs (cards / Generated Files)
    // stay visible after refetch.
    if (
      isThinkingStepPart(part) &&
      !isPausingToolPart(part) &&
      !isCodeInterpreterToolPart(part) &&
      !(isToolUIPart(part) && getProjectHandoverResult(part) !== null)
    ) {
      currentThinkingParts.push(part);
      continue;
    }

    flushThinkingParts();

    renderItems.push({
      type: 'part',
      part,
    });
  }

  flushThinkingParts();

  return renderItems;
};
