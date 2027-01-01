import { Injectable, Logger } from '@nestjs/common';
import axios from 'axios';

import {
  DEFAULT_WHATSAPP_GRAPH_VERSION,
  postWhatsappMessage,
} from 'src/engine/core-modules/arx-chat/services/whatsapp-api/whatsapp-graph-api.util';
import {
  getWhatsappTemplateEntry,
  resolveTemplateParams,
  type WhatsappTemplateContext,
} from 'src/engine/core-modules/arx-chat/services/whatsapp-api/facebook-whatsapp/whatsapp-template.registry';
import { WorkspaceQueryService } from 'src/engine/core-modules/workspace-modifications/workspace-modifications.service';

export type SendWhatsappTemplateInput = {
  // Digits only, with country code
  recipient: string;
  templateName: string;
  context: WhatsappTemplateContext;
  // Meta template language code; the approved candidate templates are all 'en'
  languageCode?: string;
};

export type SendWhatsappTemplateResult =
  | { status: 'sent'; messageId: string | null }
  | { status: 'failed'; error: string };

// Sends any template in the registry. The old sender was a switch that threw on
// an unknown name, so a template created in Meta could never be used; this
// builds the payload from the registry entry instead.
@Injectable()
export class WhatsappTemplateSenderService {
  private readonly logger = new Logger(WhatsappTemplateSenderService.name);

  constructor(private readonly workspaceQueryService: WorkspaceQueryService) {}

  // Names Meta reports as APPROVED. The selector must never offer a template
  // that is still in review or was rejected, because sending it fails.
  async listApprovedTemplateNames(apiToken: string): Promise<string[]> {
    try {
      const workspaceId =
        await this.workspaceQueryService.getWorkspaceIdFromToken(apiToken);
      const { apiToken: whatsappApiToken, assetId } =
        await this.workspaceQueryService.getMetaWhatsappCredentials(
          workspaceId,
        );

      if (!whatsappApiToken || !assetId) {
        return [];
      }

      const names: string[] = [];
      let nextPageUrl: string | null =
        `https://graph.facebook.com/${DEFAULT_WHATSAPP_GRAPH_VERSION}/${assetId}/message_templates`;

      while (nextPageUrl) {
        const response: {
          data?: {
            data?: Array<{ name?: string; status?: string }>;
            paging?: { next?: string };
          };
        } = await axios.get(nextPageUrl, {
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${whatsappApiToken}`,
          },
        });

        for (const template of response.data?.data ?? []) {
          if (template.name && template.status === 'APPROVED') {
            names.push(template.name);
          }
        }

        nextPageUrl = response.data?.paging?.next ?? null;
      }

      return names;
    } catch (error) {
      // An unreadable template list must not block recovery; the caller treats
      // an empty list as "no filter".
      this.logger.warn(
        `Could not list approved WhatsApp templates: ${
          error instanceof Error ? error.message : String(error)
        }`,
      );

      return [];
    }
  }

  async sendTemplate(
    input: SendWhatsappTemplateInput,
    apiToken: string,
  ): Promise<SendWhatsappTemplateResult> {
    const entry = getWhatsappTemplateEntry(input.templateName);

    if (!entry) {
      return {
        status: 'failed',
        error: `Template "${input.templateName}" is not in the WhatsApp template registry`,
      };
    }

    return this.sendWithParameters(
      {
        recipient: input.recipient,
        templateName: entry.name,
        parameters: resolveTemplateParams(entry, input.context),
        languageCode: input.languageCode,
      },
      apiToken,
    );
  }

  // Sends an approved template with its body parameters already in order
  async sendWithParameters(
    input: {
      recipient: string;
      templateName: string;
      parameters: string[];
      languageCode?: string;
    },
    apiToken: string,
  ): Promise<SendWhatsappTemplateResult> {
    const workspaceId =
      await this.workspaceQueryService.getWorkspaceIdFromToken(apiToken);
    const { apiToken: whatsappApiToken, phoneNumberId } =
      await this.workspaceQueryService.getMetaWhatsappCredentials(workspaceId);

    if (!whatsappApiToken || !phoneNumberId) {
      return {
        status: 'failed',
        error:
          'Missing Meta WhatsApp credentials: set facebook_whatsapp_api_token and facebook_whatsapp_phone_number_id on the workspace, or enable use_system_meta_account',
      };
    }

    try {
      const response = await postWhatsappMessage({
        credentials: { phoneNumberId, apiToken: whatsappApiToken },
        payload: {
          messaging_product: 'whatsapp',
          to: input.recipient.replace(/\D/g, ''),
          type: 'template',
          biz_opaque_callback_data: input.templateName,
          template: {
            name: input.templateName,
            language: { code: input.languageCode ?? 'en' },
            components: [
              {
                type: 'body',
                parameters: input.parameters.map((text) => ({
                  type: 'text',
                  text,
                })),
              },
            ],
          },
        },
      });

      const messageId =
        (response?.data as { messages?: Array<{ id?: string }> } | undefined)
          ?.messages?.[0]?.id ?? null;

      return { status: 'sent', messageId };
    } catch (error) {
      const graphError = (
        error as {
          response?: {
            data?: { error?: { message?: string; code?: number } };
          };
        }
      )?.response?.data?.error;
      const detail =
        graphError?.message ??
        (error instanceof Error ? error.message : String(error));

      this.logger.error(
        `WhatsApp template ${input.templateName} to ${input.recipient} failed: ${detail}`,
      );

      return { status: 'failed', error: detail };
    }
  }
}
