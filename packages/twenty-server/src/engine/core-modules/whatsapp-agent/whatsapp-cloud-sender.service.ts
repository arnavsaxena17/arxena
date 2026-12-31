import { Injectable, Logger } from '@nestjs/common';

import axios from 'axios';
import FormData from 'form-data';
import { randomUUID } from 'crypto';

import {
  DEFAULT_WHATSAPP_GRAPH_VERSION,
  markWhatsappMessageAsRead,
  postWhatsappMessage,
} from 'src/engine/core-modules/arx-chat/services/whatsapp-api/whatsapp-graph-api.util';
import { isChatKilled } from 'src/engine/core-modules/arx-chat/utils/chat-kill-switch.util';
import { stripRecordReferences } from 'src/engine/core-modules/whatsapp-agent/utils/whatsapp-agent-reply.util';
import { isWhatsappSendSimulated } from 'src/engine/core-modules/arx-chat/utils/chat-simulation.util';

const MAX_WHATSAPP_TEXT_LENGTH = 4000;
const MEDIA_UPLOAD_TIMEOUT_MS = 60_000;
const MARK_AS_READ_TIMEOUT_MS = 2_000;

const isNonEmpty = (value?: string | null): value is string =>
  typeof value === 'string' && value.trim().length > 0;

export type SentWhatsappChunk = { text: string; messageId: string | null };

export type WhatsappOutboundMediaKind = 'document' | 'image';

export const extractWhatsappMessageId = (data: unknown): string | null => {
  const messages = (data as { messages?: Array<{ id?: unknown }> } | null)
    ?.messages;
  const id = Array.isArray(messages) ? messages[0]?.id : undefined;

  return typeof id === 'string' && id.length > 0 ? id : null;
};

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

  // The agent number is the same Meta Cloud API number the Facebook WhatsApp
  // integration uses, so it reads those vars rather than keeping a duplicate
  // credential set.
  private readonly agentPhoneNumberId =
    process.env.FACEBOOK_WHATSAPP_PHONE_NUMBER_ID?.trim() ?? '';
  private readonly apiToken =
    process.env.FACEBOOK_WHATSAPP_API_TOKEN?.trim() ?? '';
  private readonly assetId =
    process.env.FACEBOOK_WHATSAPP_ASSET_ID?.trim() ?? '';
  private readonly graphVersion = DEFAULT_WHATSAPP_GRAPH_VERSION;
  private readonly templateApprovalCache = new Map<
    string,
    { approved: boolean; checkedAt: number }
  >();

  isConfigured(): boolean {
    return isNonEmpty(this.agentPhoneNumberId) && isNonEmpty(this.apiToken);
  }

  getAgentPhoneNumberId(): string {
    return this.agentPhoneNumberId;
  }

  // Returns the WhatsApp message ID of each chunk that was accepted, so the
  // caller can log it and match delivery statuses and swipe-replies to it
  async sendText(to: string, body: string): Promise<SentWhatsappChunk[]> {
    if (isChatKilled('outbound') || isChatKilled('agent')) {
      this.logger.warn(
        'WhatsApp agent send skipped: CHAT_KILL_SWITCH is active',
      );

      return [];
    }

    if (isWhatsappSendSimulated(to)) {
      this.logger.log(`[SIMULATED, not sent] WhatsApp to ${to}: ${body}`);

      return chunkWhatsappText(
        stripRecordReferences(body),
        MAX_WHATSAPP_TEXT_LENGTH,
      ).map((text) => ({ text, messageId: `sim_${randomUUID()}` }));
    }

    if (!this.isConfigured()) {
      this.logger.warn('WhatsApp send skipped: agent number is not configured');

      return [];
    }

    const sent: SentWhatsappChunk[] = [];

    // Last line of defence: record-reference markup is an in-app affordance and
    // must never reach a phone, whichever caller built the body.
    for (const chunk of chunkWhatsappText(
      stripRecordReferences(body),
      MAX_WHATSAPP_TEXT_LENGTH,
    )) {
      try {
        this.logger.log(`Sending WhatsApp chunk to ${to}: ${chunk}`);
        const response = await postWhatsappMessage({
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
        this.logger.log(
          `WhatsApp send succeeded: ${JSON.stringify(response?.data)}`,
        );
        const messageId = extractWhatsappMessageId(response?.data);

        sent.push({ text: chunk, messageId });
      } catch (error) {
        this.logger.error(
          `WhatsApp send failed: ${
            error instanceof Error ? error.message : String(error)
          }`,
        );
      }
    }

    return sent;
  }

  // Best-effort and never throws, so callers need not wait for it
  async markAsRead(messageId: string): Promise<void> {
    // Lab ids are unknown to Meta
    if (!this.isConfigured() || !messageId.startsWith('wamid.')) {
      return;
    }

    try {
      await markWhatsappMessageAsRead({
        credentials: {
          phoneNumberId: this.agentPhoneNumberId,
          apiToken: this.apiToken,
          graphVersion: this.graphVersion,
        },
        messageId,
        timeoutMs: MARK_AS_READ_TIMEOUT_MS,
      });
    } catch (error) {
      this.logger.warn(
        `Failed to mark WhatsApp message ${messageId} as read: ${
          error instanceof Error ? error.message : String(error)
        }`,
      );
    }
  }

  // Meta only allows a template once it is APPROVED; checking first avoids
  // burning a send attempt on a template that is still in review.
  async isTemplateApproved(templateName: string): Promise<boolean> {
    if (!this.isConfigured() || !isNonEmpty(this.assetId)) {
      return true;
    }

    const cached = this.templateApprovalCache.get(templateName);

    if (cached && Date.now() - cached.checkedAt < 5 * 60 * 1000) {
      return cached.approved;
    }

    try {
      const response = await axios.get<{
        data?: Array<{ name?: string; status?: string }>;
      }>(
        `https://graph.facebook.com/${this.graphVersion}/${this.assetId}/message_templates`,
        {
          params: { name: templateName, fields: 'name,status' },
          headers: { Authorization: `Bearer ${this.apiToken}` },
        },
      );

      const approved = (response.data?.data ?? []).some(
        (template) =>
          template.name === templateName && template.status === 'APPROVED',
      );

      this.templateApprovalCache.set(templateName, {
        approved,
        checkedAt: Date.now(),
      });

      return approved;
    } catch (error) {
      this.logger.warn(
        `Could not check WhatsApp template approval for ${templateName}: ${
          error instanceof Error ? error.message : String(error)
        }`,
      );

      return false;
    }
  }

  // Sends an approved template through the agent number. Used when the
  // recruiter's 24h customer-service window is closed and free-form text is
  // not allowed.
  async sendTemplate({
    to,
    templateName,
    parameters,
    languageCode = 'en',
  }: {
    to: string;
    templateName: string;
    parameters: string[];
    languageCode?: string;
  }): Promise<{ messageId: string | null } | null> {
    if (isChatKilled('outbound') || isChatKilled('agent')) {
      this.logger.warn(
        'WhatsApp agent template send skipped: CHAT_KILL_SWITCH is active',
      );

      return null;
    }

    if (isWhatsappSendSimulated(to)) {
      this.logger.log(
        `[SIMULATED, not sent] WhatsApp template ${templateName} to ${to}: ${parameters.join(' | ')}`,
      );

      return { messageId: `sim_${randomUUID()}` };
    }

    if (!this.isConfigured()) {
      this.logger.warn(
        'WhatsApp template send skipped: agent number is not configured',
      );

      return null;
    }

    if (!(await this.isTemplateApproved(templateName))) {
      this.logger.warn(
        `WhatsApp template ${templateName} is not approved yet; skipping send`,
      );

      return null;
    }

    try {
      const response = await postWhatsappMessage({
        credentials: {
          phoneNumberId: this.agentPhoneNumberId,
          apiToken: this.apiToken,
          graphVersion: this.graphVersion,
        },
        payload: {
          messaging_product: 'whatsapp',
          to,
          type: 'template',
          template: {
            name: templateName,
            language: { code: languageCode },
            components: [
              {
                type: 'body',
                parameters: parameters.map((text) => ({ type: 'text', text })),
              },
            ],
          },
        },
      });

      return { messageId: extractWhatsappMessageId(response?.data) };
    } catch (error) {
      this.logger.error(
        `WhatsApp template send failed: ${
          error instanceof Error ? error.message : String(error)
        }`,
      );

      return null;
    }
  }

  // Meta will not accept bytes on the message call: the file is uploaded to
  // /media first and the returned id is what the message references.
  async sendMedia({
    to,
    kind,
    buffer,
    filename,
    mimeType,
    caption,
  }: {
    to: string;
    kind: WhatsappOutboundMediaKind;
    buffer: Buffer;
    filename: string;
    mimeType: string;
    caption?: string;
  }): Promise<{ messageId: string | null } | null> {
    if (isChatKilled('outbound') || isChatKilled('agent')) {
      this.logger.warn(
        'WhatsApp agent media send skipped: CHAT_KILL_SWITCH is active',
      );

      return null;
    }

    if (isWhatsappSendSimulated(to)) {
      this.logger.log(
        `[SIMULATED, not sent] WhatsApp ${kind} to ${to}: ${filename}${caption ? ` - ${caption}` : ''}`,
      );

      return { messageId: `sim_${randomUUID()}` };
    }

    if (!this.isConfigured()) {
      this.logger.warn(
        'WhatsApp media send skipped: agent number is not configured',
      );

      return null;
    }

    try {
      const mediaId = await this.uploadMedia({ buffer, filename, mimeType });

      if (!isNonEmpty(mediaId)) {
        return null;
      }

      const trimmedCaption = caption?.trim();
      const response = await postWhatsappMessage({
        credentials: {
          phoneNumberId: this.agentPhoneNumberId,
          apiToken: this.apiToken,
          graphVersion: this.graphVersion,
        },
        payload: {
          messaging_product: 'whatsapp',
          to,
          type: kind,
          [kind]: {
            id: mediaId,
            ...(kind === 'document' ? { filename } : {}),
            ...(isNonEmpty(trimmedCaption) ? { caption: trimmedCaption } : {}),
          },
        },
      });

      return { messageId: extractWhatsappMessageId(response?.data) };
    } catch (error) {
      this.logger.error(
        `WhatsApp media send failed: ${
          error instanceof Error ? error.message : String(error)
        }`,
      );

      return null;
    }
  }

  private async uploadMedia({
    buffer,
    filename,
    mimeType,
  }: {
    buffer: Buffer;
    filename: string;
    mimeType: string;
  }): Promise<string | null> {
    const form = new FormData();

    form.append('messaging_product', 'whatsapp');
    form.append('file', buffer, { filename, contentType: mimeType });

    const response = await axios.post<{ id?: string }>(
      `https://graph.facebook.com/${this.graphVersion}/${this.agentPhoneNumberId}/media`,
      form,
      {
        headers: {
          Authorization: `Bearer ${this.apiToken}`,
          ...form.getHeaders(),
        },
        maxBodyLength: Infinity,
        timeout: MEDIA_UPLOAD_TIMEOUT_MS,
      },
    );

    return isNonEmpty(response.data?.id) ? response.data.id : null;
  }
}
