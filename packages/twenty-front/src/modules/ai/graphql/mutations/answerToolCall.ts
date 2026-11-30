import { gql } from '@apollo/client';

export const ANSWER_TOOL_CALL = gql`
  mutation AnswerToolCall(
    $threadId: UUID!
    $toolCallId: String!
    $response: JSON!
    $modelId: String
  ) {
    answerToolCall(
      threadId: $threadId
      toolCallId: $toolCallId
      response: $response
      modelId: $modelId
    ) {
      messageId
      queued
      streamId
    }
  }
`;
