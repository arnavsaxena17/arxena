import { type DynamicToolUIPart, type ToolUIPart } from 'ai';
import { isNonEmptyString } from '@sniptt/guards';

export type ProjectHandoverResult = {
  threadId: string;
  projectLabel: string;
  handover: string;
};

// focus_project in the app returns the project thread instead of sending a
// WhatsApp message. It can run directly or through execute_tool, so the part
// is recognized by its output.
export const getProjectHandoverResult = (
  toolPart: ToolUIPart | DynamicToolUIPart,
): ProjectHandoverResult | null => {
  if (toolPart.state !== 'output-available') {
    return null;
  }

  const result = (
    toolPart.output as {
      result?: {
        webHandover?: unknown;
        threadId?: unknown;
        projectLabel?: unknown;
        handover?: unknown;
      };
    } | null
  )?.result;

  if (
    result?.webHandover !== true ||
    !isNonEmptyString(result.threadId) ||
    !isNonEmptyString(result.projectLabel)
  ) {
    return null;
  }

  return {
    threadId: result.threadId,
    projectLabel: result.projectLabel,
    handover: isNonEmptyString(result.handover) ? result.handover : '',
  };
};
