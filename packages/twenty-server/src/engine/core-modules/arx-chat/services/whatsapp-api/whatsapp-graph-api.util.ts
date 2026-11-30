import axios from 'axios';

// One place for the Meta Graph API message-send request shape. Callers differ
// only in where their credentials come from (workspace API keys, platform env
// vars) and which Graph version they pin, so both are parameters here.
export type WhatsappGraphCredentials = {
  phoneNumberId: string;
  apiToken: string;
  graphVersion?: string;
};

export const DEFAULT_WHATSAPP_GRAPH_VERSION = 'v21.0';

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

export const postWhatsappMessage = async ({
  credentials,
  payload,
}: {
  credentials: WhatsappGraphCredentials;
  payload: Record<string, unknown>;
}) => {
  const response = await axios.post(
    buildWhatsappMessagesUrl(credentials),
    payload,
    { headers: buildWhatsappAuthHeaders(credentials.apiToken) },
  );

  return response;
};
