import { type StreamErrorPayload } from 'src/engine/metadata-modules/ai/ai-chat/utils/map-error-to-stream-error.util';

export type AgentChatThreadLastStreamError = StreamErrorPayload & {
  failedAt: string;
  // The stream that failed; absent on errors recorded before this was kept
  streamId?: string;
};
