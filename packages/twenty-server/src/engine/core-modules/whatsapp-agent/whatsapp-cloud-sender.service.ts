import { Injectable, Logger } from '@nestjs/common';

import { postWhatsappMessage } from 'src/engine/core-modules/arx-chat/services/whatsapp-api/whatsapp-graph-api.util';

const MAX_WHATSAPP_TEXT_LENGTH = 4000;

const isNonEmpty = (value?: string | null): value is string =>
  typeof value === 'string' && value.trim().length > 0;

export const chunkWhatsappText = (text: string, limit: number): string[] => {
  const trimmed = text.trim();

  if (trimmed.length <= limit) {
    return [trimmed];
  }

  const chunks: string[] = [];
  let remaining = trimmed;

  while (remaining.length > limit) {
    const window = remaining.slice(0, limit);
    const breakAt = Math.max(
      window.lastIndexOf('\n\n'),
      window.lastIndexOf('\n'),
      window.lastIndexOf('. '),
    );
    const cut = breakAt > limit * 0.5 ? breakAt + 1 : limit;

    chunks.push(remaining.slice(0, cut).trim());
    remaining = remaining.slice(cut).trim();
  }

  if (remaining.length > 0) {
    chunks.push(remaining);
  }

  return chunks;
};

// Sends plain text through the Meta Cloud API agent number. Shared by the
// inbound agent and the signup binding flow so both use one credential set.
@Injectable()
export class WhatsappCloudSenderService {
  private readonly logger = new Logger(WhatsappCloudSenderService.name);

  private readonly agentPhoneNumberId =
    process.env.WHATSAPP_AGENT_PHONE_NUMBER_ID ?? '';
  private readonly apiToken = process.env.WHATSAPP_AGENT_API_TOKEN ?? '';
  private readonly graphVersion =
    process.env.WHATSAPP_AGENT_GRAPH_VERSION ?? 'v21.0';

  isConfigured(): boolean {
    return isNonEmpty(this.agentPhoneNumberId) && isNonEmpty(this.apiToken);
  }

  getAgentPhoneNumberId(): string {
    return this.agentPhoneNumberId;
  }

  async sendText(to: string, body: string): Promise<void> {
    if (!this.isConfigured()) {
      this.logger.warn('WhatsApp send skipped: agent number is not configured');

      return;
    }

    for (const chunk of chunkWhatsappText(body, MAX_WHATSAPP_TEXT_LENGTH)) {
      try {
        await postWhatsappMessage({
          credentials: {
            phoneNumberId: this.agentPhoneNumberId,
            apiToken: this.apiToken,
            graphVersion: this.graphVersion,
          },
          payload: {
            messaging_product: 'whatsapp',
            to,
            type: 'text',
            text: { body: chunk, preview_url: false },
          },
        });
      } catch (error) {
        this.logger.error(
          `WhatsApp send failed: ${
            error instanceof Error ? error.message : String(error)
          }`,
        );
      }
    }
  }
}
