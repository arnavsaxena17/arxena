// WhatsApp accepts a free-form message later than this after the person last
// wrote, and then never delivers it. Only an approved template gets through.
const REPLY_WINDOW_MS = 24 * 60 * 60 * 1000;

export const isReplyWindowOpen = (
  lastInboundAt: Date | string | null | undefined,
): boolean =>
  Boolean(lastInboundAt) &&
  Date.now() - new Date(lastInboundAt as Date | string).getTime() <
    REPLY_WINDOW_MS;

export const TEMPLATE_NOT_SENT_REASON =
  'Not sent: this client last wrote more than 24 hours ago, and WhatsApp did not take the approved template either. Use email or ask the recruiter to call them.';

export const FILE_WINDOW_CLOSED_REASON =
  'Not sent: this client last wrote more than 24 hours ago, and WhatsApp does not deliver files after that. Ask them to reply with message_client, which still reaches them, and send the file once they do; or email it.';
