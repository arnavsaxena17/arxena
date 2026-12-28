import { dispatchBrowserEvent } from '@/browser-event/utils/dispatchBrowserEvent';
import { useResyncMetadataStore } from '@/metadata-store/hooks/useResyncMetadataStore';
import { useApolloCoreClient } from '@/object-metadata/hooks/useApolloCoreClient';
import { SSE_CATCH_UP_AFTER_PAUSE_EVENT_NAME } from '@/sse-db-event/constants/SseCatchUpAfterPauseEventName';
import { activeQueryListenersState } from '@/sse-db-event/states/activeQueryListenersState';
import { areSseStreamsPausedState } from '@/sse-db-event/states/areSseStreamsPausedState';
import { requiredQueryListenersState } from '@/sse-db-event/states/requiredQueryListenersState';
import { shouldCatchUpAfterSsePauseState } from '@/sse-db-event/states/shouldCatchUpAfterSsePauseState';
import { sseEventStreamReadyState } from '@/sse-db-event/states/sseEventStreamReadyState';
import { useAtomState } from '@/ui/utilities/state/jotai/hooks/useAtomState';
import { useAtomStateValue } from '@/ui/utilities/state/jotai/hooks/useAtomStateValue';
import { useEffect } from 'react';

export const SSECatchUpAfterPauseEffect = () => {
  const apolloCoreClient = useApolloCoreClient();
  const { resyncMetadataStore } = useResyncMetadataStore();

  const [shouldCatchUpAfterSsePause, setShouldCatchUpAfterSsePause] =
    useAtomState(shouldCatchUpAfterSsePauseState);
  const areSseStreamsPaused = useAtomStateValue(areSseStreamsPausedState);
  const sseEventStreamReady = useAtomStateValue(sseEventStreamReadyState);
  const requiredQueryListeners = useAtomStateValue(requiredQueryListenersState);
  const activeQueryListeners = useAtomStateValue(activeQueryListenersState);

  const areAllQueriesListening = requiredQueryListeners.every(
    (requiredListener) =>
      activeQueryListeners.some(
        (activeListener) => activeListener.queryId === requiredListener.queryId,
      ),
  );

  // Refetching before every query is listened to again would lose the changes
  // made in between.
  const canCatchUp =
    shouldCatchUpAfterSsePause &&
    !areSseStreamsPaused &&
    sseEventStreamReady &&
    areAllQueriesListening;

  useEffect(() => {
    if (!canCatchUp) {
      return;
    }

    setShouldCatchUpAfterSsePause(false);
    resyncMetadataStore();
    // Record tables and boards load imperatively, so they listen to the event
    dispatchBrowserEvent(SSE_CATCH_UP_AFTER_PAUSE_EVENT_NAME);
    void apolloCoreClient.refetchQueries({ include: 'active' });
  }, [
    canCatchUp,
    setShouldCatchUpAfterSsePause,
    resyncMetadataStore,
    apolloCoreClient,
  ]);

  return null;
};
