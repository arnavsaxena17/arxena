import { act, render } from '@testing-library/react';
import { type Client, type Sink } from 'graphql-sse';
import { Provider as JotaiProvider } from 'jotai';

import { currentUserState } from '@/auth/states/currentUserState';
import { SSECatchUpAfterPauseEffect } from '@/sse-db-event/components/SSECatchUpAfterPauseEffect';
import { SSEEventStreamEffect } from '@/sse-db-event/components/SSEEventStreamEffect';
import { SSEPauseWhenHiddenEffect } from '@/sse-db-event/components/SSEPauseWhenHiddenEffect';
import { HIDDEN_TAB_STREAM_RELEASE_DELAY_IN_MS } from '@/sse-db-event/constants/HiddenTabStreamReleaseDelayInMs';
import { SSE_CATCH_UP_AFTER_PAUSE_EVENT_NAME } from '@/sse-db-event/constants/SseCatchUpAfterPauseEventName';
import { activeQueryListenersState } from '@/sse-db-event/states/activeQueryListenersState';
import { requiredQueryListenersState } from '@/sse-db-event/states/requiredQueryListenersState';
import { sseClientState } from '@/sse-db-event/states/sseClientState';
import { sseEventStreamIdState } from '@/sse-db-event/states/sseEventStreamIdState';
import {
  jotaiStore,
  resetJotaiStore,
} from '@/ui/utilities/state/jotai/jotaiStore';
import { OnboardingStatus } from '~/generated-metadata/graphql';

const mockRefetchQueries = jest.fn();
const mockResyncMetadataStore = jest.fn();

jest.mock('@/auth/hooks/useHasAccessTokenPair', () => ({
  useHasAccessTokenPair: () => true,
}));
jest.mock('@/object-metadata/states/objectMetadataItemsSelector', () => {
  const { atom } = jest.requireActual('jotai');

  return { objectMetadataItemsSelector: { atom: atom([{ id: 'object' }]) } };
});
jest.mock('@/object-metadata/hooks/useApolloCoreClient', () => {
  const client = {
    refetchQueries: (options: unknown) => mockRefetchQueries(options),
  };

  return { useApolloCoreClient: () => client };
});
jest.mock('@/metadata-store/hooks/useResyncMetadataStore', () => ({
  useResyncMetadataStore: () => ({
    resyncMetadataStore: mockResyncMetadataStore,
  }),
}));
jest.mock(
  '@/sse-db-event/hooks/useDispatchMetadataEventsFromSseToBrowserEvents',
  () => ({
    useDispatchMetadataEventsFromSseToBrowserEvents: () => ({
      dispatchMetadataEventsFromSseToBrowserEvents: jest.fn(),
    }),
  }),
);
jest.mock(
  '@/sse-db-event/hooks/useDispatchObjectRecordEventsFromSseToBrowserEvents',
  () => ({
    useDispatchObjectRecordEventsFromSseToBrowserEvents: () => ({
      dispatchObjectRecordEventsFromSseToBrowserEvents: jest.fn(),
    }),
  }),
);
jest.mock(
  '@/sse-db-event/hooks/useTriggerOptimisticEffectFromSseEvents',
  () => ({
    useTriggerOptimisticEffectFromSseEvents: () => ({
      triggerOptimisticEffectFromSseEvents: jest.fn(),
    }),
  }),
);

const QUERY_LISTENER = {
  queryId: 'record-table',
  operationSignature: { objectNameSingular: 'person', variables: {} },
};

let visibilityState: DocumentVisibilityState = 'visible';
let openStreams: Sink[] = [];

// Like graphql-sse, completes a disposed subscription asynchronously
const subscribe = jest.fn((_request: unknown, sink: Sink) => {
  openStreams.push(sink);

  return () => {
    openStreams = openStreams.filter((openSink) => openSink !== sink);
    void Promise.resolve().then(() => sink.complete());
  };
});

const setVisibility = async (state: DocumentVisibilityState) => {
  visibilityState = state;
  await act(async () => {
    document.dispatchEvent(new Event('visibilitychange'));
  });
};

const advance = async (durationInMs: number) => {
  await act(async () => {
    await jest.advanceTimersByTimeAsync(durationInMs);
  });
};

const receiveFirstEvent = async () => {
  await act(async () => {
    openStreams[0].next({ data: { onEventSubscription: null } });
  });
};

const renderEffects = async () => {
  await act(async () => {
    render(
      <JotaiProvider store={jotaiStore}>
        <SSEEventStreamEffect />
        <SSEPauseWhenHiddenEffect />
        <SSECatchUpAfterPauseEffect />
      </JotaiProvider>,
    );
  });
};

describe('hidden tab stream release', () => {
  const handleCatchUp = jest.fn();

  beforeEach(() => {
    jest.useFakeTimers();
    jest.clearAllMocks();
    resetJotaiStore();
    openStreams = [];
    visibilityState = 'visible';
    jest
      .spyOn(document, 'visibilityState', 'get')
      .mockImplementation(() => visibilityState);
    window.addEventListener(SSE_CATCH_UP_AFTER_PAUSE_EVENT_NAME, handleCatchUp);

    jotaiStore.set(sseClientState.atom, { subscribe } as unknown as Client);
    jotaiStore.set(currentUserState.atom, {
      onboardingStatus: OnboardingStatus.COMPLETED,
    } as never);
    jotaiStore.set(requiredQueryListenersState.atom, [QUERY_LISTENER]);
    jotaiStore.set(activeQueryListenersState.atom, [QUERY_LISTENER]);
  });

  afterEach(() => {
    window.removeEventListener(
      SSE_CATCH_UP_AFTER_PAUSE_EVENT_NAME,
      handleCatchUp,
    );
    jest.restoreAllMocks();
    jest.useRealTimers();
  });

  it('should keep the stream when the tab is hidden only briefly', async () => {
    await renderEffects();
    await setVisibility('hidden');
    await advance(HIDDEN_TAB_STREAM_RELEASE_DELAY_IN_MS - 1);
    await setVisibility('visible');
    await advance(HIDDEN_TAB_STREAM_RELEASE_DELAY_IN_MS * 2);

    expect(openStreams).toHaveLength(1);
    expect(subscribe).toHaveBeenCalledTimes(1);
    expect(handleCatchUp).not.toHaveBeenCalled();
  });

  it('should close the stream and stay closed while the tab is hidden', async () => {
    await renderEffects();
    await setVisibility('hidden');
    await advance(HIDDEN_TAB_STREAM_RELEASE_DELAY_IN_MS * 3);

    expect(openStreams).toHaveLength(0);
    expect(subscribe).toHaveBeenCalledTimes(1);
    expect(jotaiStore.get(sseEventStreamIdState.atom)).toBeNull();
  });

  it('should reopen exactly one stream each time the tab is shown again', async () => {
    await renderEffects();

    for (const expectedSubscriptions of [2, 3]) {
      await setVisibility('hidden');
      await advance(HIDDEN_TAB_STREAM_RELEASE_DELAY_IN_MS);
      await setVisibility('visible');
      await advance(1000);

      expect(openStreams).toHaveLength(1);
      expect(subscribe).toHaveBeenCalledTimes(expectedSubscriptions);
    }
  });

  it('should catch up once, only after queries are listened to again', async () => {
    await renderEffects();
    await setVisibility('hidden');
    await advance(HIDDEN_TAB_STREAM_RELEASE_DELAY_IN_MS);
    await setVisibility('visible');
    await receiveFirstEvent();

    expect(handleCatchUp).not.toHaveBeenCalled();

    await act(async () => {
      jotaiStore.set(activeQueryListenersState.atom, [QUERY_LISTENER]);
    });

    expect(handleCatchUp).toHaveBeenCalledTimes(1);
    expect(mockResyncMetadataStore).toHaveBeenCalledTimes(1);
    expect(mockRefetchQueries).toHaveBeenCalledTimes(1);
    expect(mockRefetchQueries).toHaveBeenCalledWith({ include: 'active' });
  });
});
