import { isToolUIPart } from 'ai';
import { isDefined } from 'twenty-shared/utils';

import { AgentChatComponentInstanceContext } from '@/ai/contexts/AgentChatComponentInstanceContext';
import { agentChatDisplayedThreadState } from '@/ai/states/agentChatDisplayedThreadState';
import { agentChatMessagesComponentFamilyState } from '@/ai/states/agentChatMessagesComponentFamilyState';
import { type AgentChatPendingPausingTool } from '@/ai/types/AgentChatPendingPausingTool';
import { readPendingPausingTool } from '@/ai/utils/readPendingPausingTool';
import { createAtomComponentSelector } from '@/ui/utilities/state/jotai/utils/createAtomComponentSelector';

export const agentChatPendingPausingToolComponentSelector =
  createAtomComponentSelector<AgentChatPendingPausingTool | null>({
    key: 'agentChatPendingPausingToolComponentSelector',
    componentInstanceContext: AgentChatComponentInstanceContext,
    get:
      ({ instanceId }) =>
      ({ get }) => {
        const currentThreadId = get(agentChatDisplayedThreadState);

        const messages = get(agentChatMessagesComponentFamilyState, {
          instanceId,
          familyKey: { threadId: currentThreadId },
        });

        const lastAssistantMessage = [...messages]
          .reverse()
          .find((message) => message.role === 'assistant');

        if (!isDefined(lastAssistantMessage)) {
          return null;
        }

        for (const part of lastAssistantMessage.parts) {
          if (!isToolUIPart(part)) {
            continue;
          }

          const pendingTool = readPendingPausingTool({
            part,
            messageId: lastAssistantMessage.id,
          });

          if (isDefined(pendingTool)) {
            return pendingTool;
          }
        }

        return null;
      },
  });
