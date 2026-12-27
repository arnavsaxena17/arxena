import { Injectable, Logger } from '@nestjs/common';

import axios from 'axios';

import { createOpenRouterClient } from 'src/engine/core-modules/llm-chat-model/utils/open-router.util';
import { OPENROUTER_TRANSCRIPTION_MODEL } from 'src/engine/core-modules/metered-llm/utils/transcribe-with-open-router.util';
import { DEFAULT_WHATSAPP_GRAPH_VERSION } from 'src/engine/core-modules/arx-chat/services/whatsapp-api/whatsapp-graph-api.util';
import { isSimulatedMediaId } from 'src/engine/core-modules/arx-chat/utils/chat-simulation.util';
import { FileAiChatService } from 'src/engine/core-modules/file/file-ai-chat/services/file-ai-chat.service';
import { MeteredLlmService } from 'src/engine/core-modules/metered-llm/metered-llm.service';
import { type AiChatFileAttachment } from 'src/engine/metadata-modules/ai/ai-chat/types/ai-chat-file-attachment.type';

const MEDIA_LOOKUP_TIMEOUT_MS = 30_000;
const MEDIA_DOWNLOAD_TIMEOUT_MS = 60_000;
// Meta caps inbound media at 16MB for documents and 100MB overall; anything
// larger is not something the model can read anyway.
const MAX_MEDIA_BYTES = 100 * 1024 * 1024;

const isNonEmpty = (value?: string | null): value is string =>
  typeof value === 'string' && value.trim().length > 0;

export type DownloadedWhatsappMedia = {
  buffer: Buffer;
  mimeType: string;
};

// Turns a Meta media id into bytes, then into the same AgentChat file Ask AI
// uploads, so the rest of the attachment pipeline works unchanged.
@Injectable()
export class WhatsappAgentMediaService {
  private readonly logger = new Logger(WhatsappAgentMediaService.name);

  private readonly agentPhoneNumberId =
    process.env.FACEBOOK_WHATSAPP_PHONE_NUMBER_ID?.trim() ?? '';
  private readonly apiToken =
    process.env.FACEBOOK_WHATSAPP_API_TOKEN?.trim() ?? '';
  private readonly graphVersion = DEFAULT_WHATSAPP_GRAPH_VERSION;

  constructor(
    private readonly fileAiChatService: FileAiChatService,
    private readonly meteredLlmService: MeteredLlmService,
  ) {}

  isConfigured(): boolean {
    return isNonEmpty(this.agentPhoneNumberId) && isNonEmpty(this.apiToken);
  }

  // Two Graph calls: the media id resolves to a short-lived URL, and that URL
  // is what actually serves the bytes. Both need the bearer token.
  async downloadMedia(
    mediaId: string,
  ): Promise<DownloadedWhatsappMedia | null> {
    // The lab has no Meta media to fetch: a document sent in simulation is
    // represented by a minimal valid PDF so the attachment pipeline still runs.
    if (isSimulatedMediaId(mediaId)) {
      return {
        buffer: Buffer.from(
          '%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj\n2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj\n3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 200 200]>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF\n',
        ),
        mimeType: 'application/pdf',
      };
    }

    if (!this.isConfigured()) {
      this.logger.warn(
        'WhatsApp media download skipped: agent number is not configured',
      );

      return null;
    }

    try {
      const lookup = await axios.get<{ url?: string; mime_type?: string }>(
        `https://graph.facebook.com/${this.graphVersion}/${mediaId}`,
        {
          headers: { Authorization: `Bearer ${this.apiToken}` },
          timeout: MEDIA_LOOKUP_TIMEOUT_MS,
        },
      );

      const downloadUrl = lookup.data?.url;

      if (!isNonEmpty(downloadUrl)) {
        this.logger.warn(`WhatsApp media ${mediaId} returned no download URL`);

        return null;
      }

      const download = await axios.get<ArrayBuffer>(downloadUrl, {
        headers: { Authorization: `Bearer ${this.apiToken}` },
        responseType: 'arraybuffer',
        timeout: MEDIA_DOWNLOAD_TIMEOUT_MS,
        maxContentLength: MAX_MEDIA_BYTES,
      });

      const buffer = Buffer.from(download.data);

      if (buffer.length === 0) {
        return null;
      }

      return {
        buffer,
        mimeType: isNonEmpty(lookup.data?.mime_type)
          ? lookup.data.mime_type
          : 'application/octet-stream',
      };
    } catch (error) {
      this.logger.error(
        `WhatsApp media download failed for ${mediaId}: ${
          error instanceof Error ? error.message : String(error)
        }`,
      );

      return null;
    }
  }

  // FileFolder.AgentChat is what buildFilePartsFromAttachments accepts, so the
  // file is usable as a chat attachment the moment it lands.
  async storeAsAgentChatFile({
    buffer,
    filename,
    workspaceId,
  }: {
    buffer: Buffer;
    filename: string;
    workspaceId: string;
  }): Promise<AiChatFileAttachment | null> {
    try {
      const saved = await this.fileAiChatService.uploadFile({
        file: buffer,
        filename,
        workspaceId,
      });

      return { id: saved.id, filename };
    } catch (error) {
      this.logger.error(
        `Storing WhatsApp media as an agent chat file failed: ${
          error instanceof Error ? error.message : String(error)
        }`,
      );

      return null;
    }
  }

  // Voice notes are billed as AI_TRANSCRIPTION. Whisper reads ogg/opus
  // directly, so the buffer is sent as is.
  async transcribeAudio({
    buffer,
    filename,
    workspaceId,
    userWorkspaceId,
  }: {
    buffer: Buffer;
    filename: string;
    workspaceId: string;
    userWorkspaceId: string;
  }): Promise<string | null> {
    try {
      const result = await this.meteredLlmService.openAiTranscription(
        {
          workspaceId,
          feature: 'AI_TRANSCRIPTION',
          userWorkspaceId,
          keySource: 'platform',
        },
        createOpenRouterClient(),
        {
          audio: buffer,
          filename,
          model: OPENROUTER_TRANSCRIPTION_MODEL,
        },
      );

      return isNonEmpty(result.text) ? result.text : null;
    } catch (error) {
      this.logger.error(
        `WhatsApp voice note transcription failed: ${
          error instanceof Error ? error.message : String(error)
        }`,
      );

      return null;
    }
  }
}
