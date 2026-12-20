import { useStore } from 'jotai';
import { PROJECT_HANDOVER_MESSAGE_PREFIX } from 'twenty-shared/ai';
import { isDefined } from 'twenty-shared/utils';

import { useSwitchAgentChatThreadWithDraft } from '@/ai/hooks/useSwitchAgentChatThreadWithDraft';
import { agentChatDraftsByThreadIdState } from '@/ai/states/agentChatDraftsByThreadIdState';
import { agentChatInputState } from '@/ai/states/agentChatInputState';
import { agentChatPrepromptState } from '@/ai/states/agentChatPrepromptState';
import { metadataStoreState } from '@/metadata-store/states/metadataStoreState';
import { type FlatAgentChatThread } from '@/metadata-store/types/FlatAgentChatThread';
import { useSetAtomState } from '@/ui/utilities/state/jotai/hooks/useSetAtomState';

export const useContinueInProjectThread = () => {
  const store = useStore();
  const { switchThreadWithDraft } = useSwitchAgentChatThreadWithDraft();
  const setAgentChatInput = useSetAtomState(agentChatInputState);
  const setAgentChatDraftsByThreadId = useSetAtomState(
    agentChatDraftsByThreadIdState,
  );
  const setAgentChatPreprompt = useSetAtomState(agentChatPrepromptState);

  const continueInProjectThread = ({
    threadId,
    handover,
  }: {
    threadId: string;
    handover: string;
  }) => {
    const entry = store.get(metadataStoreState.atomFamily('agentChatThreads'));
    const threads = (
      entry.status === 'draft-pending' ? entry.draft : entry.current
    ) as FlatAgentChatThread[];
    const projectThread = threads.find((thread) => thread.id === threadId);

    switchThreadWithDraft(threadId);

    // The handover is sent once, into a thread that has not started yet.
    // A second click, or a thread already running on WhatsApp, only switches.
    if (isDefined(projectThread?.lastMessageAt) || handover.length === 0) {
      return;
    }

    const text = `${PROJECT_HANDOVER_MESSAGE_PREFIX} ${handover}`;

    setAgentChatInput(text);
    setAgentChatDraftsByThreadId((previous) => ({
      ...previous,
      [threadId]: text,
    }));
    setAgentChatPreprompt({ text, mode: 'SEND' });
  };

  return { continueInProjectThread };
};
