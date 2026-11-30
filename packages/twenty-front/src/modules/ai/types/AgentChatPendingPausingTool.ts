import {
  type AskQuestionItem,
  type ProposedToolCall,
  type RequestFormField,
} from 'twenty-shared/ai';

export type AgentChatPendingQuestion = {
  kind: 'question';
  messageId: string;
  toolCallId: string;
  questions: AskQuestionItem[];
};

export type AgentChatPendingForm = {
  kind: 'form';
  messageId: string;
  toolCallId: string;
  fields: RequestFormField[];
};

export type AgentChatPendingToolCallProposal = {
  kind: 'proposal';
  messageId: string;
  toolCallId: string;
  proposal: ProposedToolCall;
};

// A pausing tool call the person still has to answer, in the shape its card needs
export type AgentChatPendingPausingTool =
  | AgentChatPendingQuestion
  | AgentChatPendingForm
  | AgentChatPendingToolCallProposal;
