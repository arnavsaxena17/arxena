import { HIDDEN_TAB_STREAM_RELEASE_DELAY_IN_MS } from '@/sse-db-event/constants/HiddenTabStreamReleaseDelayInMs';
import { activeQueryListenersState } from '@/sse-db-event/states/activeQueryListenersState';
import { areSseStreamsPausedState } from '@/sse-db-event/states/areSseStreamsPausedState';
import { shouldCatchUpAfterSsePauseState } from '@/sse-db-event/states/shouldCatchUpAfterSsePauseState';
import { useStore } from 'jotai';
import { useEffect } from 'react';

// Browsers allow 6 HTTP/1.1 connections per host across all tabs, and each
// stream holds one. Hidden tabs give theirs back so other tabs can load.
export const SSEPauseWhenHiddenEffect = () => {
  const store = useStore();

  useEffect(() => {
    let releaseTimer: ReturnType<typeof setTimeout> | undefined;

    const handleVisibilityChange = () => {
      clearTimeout(releaseTimer);

      if (document.visibilityState === 'visible') {
        store.set(areSseStreamsPausedState.atom, false);

        return;
      }

      releaseTimer = setTimeout(() => {
        store.set(activeQueryListenersState.atom, []);
        store.set(shouldCatchUpAfterSsePauseState.atom, true);
        store.set(areSseStreamsPausedState.atom, true);
      }, HIDDEN_TAB_STREAM_RELEASE_DELAY_IN_MS);
    };

    handleVisibilityChange();
    document.addEventListener('visibilitychange', handleVisibilityChange);

    return () => {
      clearTimeout(releaseTimer);
      document.removeEventListener('visibilitychange', handleVisibilityChange);
    };
  }, [store]);

  return null;
};
