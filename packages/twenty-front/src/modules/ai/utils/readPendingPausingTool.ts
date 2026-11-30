import { getToolName, type DynamicToolUIPart, type ToolUIPart } from 'ai';
import {
  ASK_QUESTIONS_TOOL_NAME,
  ASK_QUESTION_TOOL_NAME,
  PROPOSE_TOOL_CALL_TOOL_NAME,
  REQUEST_FORM_TOOL_NAME,
  type AskQuestionToolResult,
  type AskQuestionsToolResult,
  type ProposeToolCallToolResult,
  type RequestFormToolInput,
} from 'twenty-shared/ai';
import { isDefined, isNonEmptyArray } from 'twenty-shared/utils';

import { type AgentChatPendingPausingTool } from '@/ai/types/AgentChatPendingPausingTool';

// Reads the card a settled-pending tool part needs, or null when the part is
// not a pausing tool this build can render
export const readPendingPausingTool = ({
  part,
  messageId,
}: {
  part: ToolUIPart | DynamicToolUIPart;
  messageId: string;
}): AgentChatPendingPausingTool | null => {
  const toolName = getToolName(part);
  const toolCallId = part.toolCallId;
  const result = (part.output as { result?: Record<string, unknown> } | null)
    ?.result;

  if (!isDefined(result) || result.status !== 'pending') {
    return null;
  }

  switch (toolName) {
    case ASK_QUESTION_TOOL_NAME: {
      const { question } = result as unknown as AskQuestionToolResult;

      return isDefined(question)
        ? { kind: 'question', messageId, toolCallId, questions: [question] }
        : null;
    }
    // Calls asked before ask_question replaced it still need an answer
    case ASK_QUESTIONS_TOOL_NAME: {
      const { questions } = result as unknown as AskQuestionsToolResult;

      return isNonEmptyArray(questions)
        ? { kind: 'question', messageId, toolCallId, questions }
        : null;
    }
    case REQUEST_FORM_TOOL_NAME: {
      // The fields come from the call's input, the pending result carries none
      const { fields } = (part.input ?? {}) as Partial<RequestFormToolInput>;

      return isNonEmptyArray(fields)
        ? { kind: 'form', messageId, toolCallId, fields }
        : null;
    }
    case PROPOSE_TOOL_CALL_TOOL_NAME: {
      const { proposal } = result as unknown as ProposeToolCallToolResult;

      return isDefined(proposal)
        ? { kind: 'proposal', messageId, toolCallId, proposal }
        : null;
    }
    default:
      return null;
  }
};
