import { MetadataStoreSSEEffect } from '@/metadata-store/effect-components/MetadataStoreSSEEffect';
import { SSECatchUpAfterPauseEffect } from '@/sse-db-event/components/SSECatchUpAfterPauseEffect';
import { SSEClientEffect } from '@/sse-db-event/components/SSEClientEffect';
import { SSEEventStreamEffect } from '@/sse-db-event/components/SSEEventStreamEffect';
import { SSEKeepAliveEffect } from '@/sse-db-event/components/SSEKeepAliveEffect';
import { SSEPauseWhenHiddenEffect } from '@/sse-db-event/components/SSEPauseWhenHiddenEffect';
import { SSEQuerySubscribeEffect } from '@/sse-db-event/components/SSEQuerySubscribeEffect';
import { type ReactNode } from 'react';

type SSEProviderProps = {
  children: ReactNode;
};

export const SSEProvider = ({ children }: SSEProviderProps) => {
  return (
    <>
      <SSEClientEffect />
      <SSEEventStreamEffect />
      <SSEQuerySubscribeEffect />
      <SSEKeepAliveEffect />
      <SSEPauseWhenHiddenEffect />
      <SSECatchUpAfterPauseEffect />
      <MetadataStoreSSEEffect />
      {children}
    </>
  );
};
