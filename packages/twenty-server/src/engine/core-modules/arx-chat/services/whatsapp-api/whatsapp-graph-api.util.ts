import { randomUUID } from 'crypto';

import axios from 'axios';

import { isWhatsappSendSimulated } from 'src/engine/core-modules/arx-chat/utils/chat-simulation.util';

// One place for the Meta Graph API message-send request shape. Callers differ
// only in where their credentials come from (workspace API keys, platform env
// vars) and which Graph version they pin, so both are parameters here.
export type WhatsappGraphCredentials = {
  phoneNumberId: string;
  apiToken: string;
  graphVersion?: string;
};

export const DEFAULT_WHATSAPP_GRAPH_VERSION = 'v27.0';

export const buildWhatsappMessagesUrl = ({
  phoneNumberId,
  graphVersion = DEFAULT_WHATSAPP_GRAPH_VERSION,
}: Pick<WhatsappGraphCredentials, 'phoneNumberId' | 'graphVersion'>): string =>
  `https://graph.facebook.com/${graphVersion}/${phoneNumberId}/messages`;

export const buildWhatsappAuthHeaders = (
  apiToken: string,
): Record<string, string> => ({
  Authorization: `Bearer ${apiToken}`,
  'Content-Type': 'application/json',
});

// Last check before Meta, for callers that do not check the allowlist. Null
// means the message may really be sent.
export const getSimulatedWhatsappResponse = (recipient: unknown) =>
  isWhatsappSendSimulated(String(recipient ?? ''))
    ? { status: 200, data: { messages: [{ id: `sim_${randomUUID()}` }] } }
    : null;

export const postWhatsappMessage = async ({
  credentials,
  payload,
}: {
  credentials: WhatsappGraphCredentials;
  payload: Record<string, unknown>;
}) => {
  const simulated = getSimulatedWhatsappResponse(payload.to);

  if (simulated) {
    return simulated;
  }

  const response = await axios.post(
    buildWhatsappMessagesUrl(credentials),
    payload,
    { headers: buildWhatsappAuthHeaders(credentials.apiToken) },
  );

  return response;
};

// Blue ticks for the sender. Meta also marks earlier messages in the same
// conversation as read, so one call per inbound batch is enough.
export const markWhatsappMessageAsRead = async ({
  credentials,
  messageId,
  timeoutMs,
}: {
  credentials: WhatsappGraphCredentials;
  messageId: string;
  timeoutMs?: number;
}) => {
  const response = await axios.post(
    buildWhatsappMessagesUrl(credentials),
    {
      messaging_product: 'whatsapp',
      status: 'read',
      message_id: messageId,
    },
    {
      headers: buildWhatsappAuthHeaders(credentials.apiToken),
      ...(timeoutMs ? { timeout: timeoutMs } : {}),
    },
  );

  return response;
};
