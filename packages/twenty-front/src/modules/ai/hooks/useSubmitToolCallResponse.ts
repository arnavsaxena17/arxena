import { CombinedGraphQLErrors } from '@apollo/client/errors';
import { useApolloClient } from '@apollo/client/react';
import { useStore } from 'jotai';
import { useCallback } from 'react';
import { isDefined } from 'twenty-shared/utils';

import { AGENT_CHAT_INSTANCE_ID } from '@/ai/constants/AgentChatInstanceId';
import { AGENT_CHAT_REFETCH_MESSAGES_EVENT_NAME } from '@/ai/constants/AgentChatRefetchMessagesEventName';
import { ANSWER_TOOL_CALL } from '@/ai/graphql/mutations/answerToolCall';
import { useAgentChatModelId } from '@/ai/hooks/useAgentChatModelId';
import { agentChatDisplayedThreadState } from '@/ai/states/agentChatDisplayedThreadState';
import { agentChatIsAwaitingFirstChunkComponentFamilyState } from '@/ai/states/agentChatIsAwaitingFirstChunkComponentFamilyState';
import { agentChatMessagesComponentFamilyState } from '@/ai/states/agentChatMessagesComponentFamilyState';
import { markPausingToolResult } from '@/ai/utils/markPausingToolResult';
import { dispatchBrowserEvent } from '@/browser-event/utils/dispatchBrowserEvent';
import { useSnackBar } from '@/ui/feedback/snack-bar-manager/hooks/useSnackBar';

export const useSubmitToolCallResponse = () => {
  const apolloClient = useApolloClient();
  const store = useStore();
  const { enqueueErrorSnackBar } = useSnackBar();
  const { modelIdForRequest } = useAgentChatModelId();

  const submitResponse = useCallback(
    async ({
      messageId,
      toolCallId,
      response,
      optimisticResult,
    }: {
      messageId: string;
      toolCallId: string;
      response: Record<string, unknown>;
      // What the card shows until the server's own result replaces it
      optimisticResult: Record<string, unknown>;
    }) => {
      const threadId = store.get(agentChatDisplayedThreadState.atom);

      if (!isDefined(threadId)) {
        return;
      }

      const messagesAtom = agentChatMessagesComponentFamilyState.atomFamily({
        instanceId: AGENT_CHAT_INSTANCE_ID,
        familyKey: { threadId },
      });
      const isAwaitingFirstChunkAtom =
        agentChatIsAwaitingFirstChunkComponentFamilyState.atomFamily({
          instanceId: AGENT_CHAT_INSTANCE_ID,
          familyKey: { threadId },
        });
      const previousMessages = store.get(messagesAtom);

      store.set(
        messagesAtom,
        markPausingToolResult(
          previousMessages,
          messageId,
          toolCallId,
          optimisticResult,
        ),
      );
      store.set(isAwaitingFirstChunkAtom, true);

      try {
        await apolloClient.mutate({
          mutation: ANSWER_TOOL_CALL,
          variables: {
            threadId,
            toolCallId,
            response,
            modelId: modelIdForRequest,
          },
        });

        dispatchBrowserEvent(AGENT_CHAT_REFETCH_MESSAGES_EVENT_NAME);
      } catch (error) {
        // The captured messages are the exact pre-answer state, so restoring
        // them brings the card back without guessing how to rebuild it
        store.set(isAwaitingFirstChunkAtom, false);
        store.set(messagesAtom, previousMessages);

        enqueueErrorSnackBar({
          apolloError: CombinedGraphQLErrors.is(error) ? error : undefined,
        });
      }
    },
    [apolloClient, store, enqueueErrorSnackBar, modelIdForRequest],
  );

  return { submitResponse };
};
