import { type ReplyCheckInput } from 'src/engine/core-modules/reply-check/types/reply-check.type';

// The candidate chat client is built with `new`, outside Nest DI, so it finds
// the service here
export type ReplyCheckBridge = {
  improve(input: ReplyCheckInput): Promise<string>;
};

let registeredReplyCheck: ReplyCheckBridge | null = null;

export const registerReplyCheck = (
  replyCheck: ReplyCheckBridge | null,
): void => {
  registeredReplyCheck = replyCheck;
};

export const getReplyCheck = (): ReplyCheckBridge | null =>
  registeredReplyCheck;
