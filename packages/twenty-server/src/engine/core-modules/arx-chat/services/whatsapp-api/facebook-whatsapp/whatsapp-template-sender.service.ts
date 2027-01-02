import { Injectable, Logger } from '@nestjs/common';
import axios from 'axios';

import {
  DEFAULT_WHATSAPP_GRAPH_VERSION,
  postWhatsappMessage,
} from 'src/engine/core-modules/arx-chat/services/whatsapp-api/whatsapp-graph-api.util';
import { renderTemplateBody } from 'src/engine/core-modules/arx-chat/services/whatsapp-api/facebook-whatsapp/render-template-body.util';
import {
  findMissingTemplateVariables,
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
  // text is what the candidate reads, when Meta could tell us the wording
  | {
      status: 'sent';
      messageId: string | null;
      text?: string;
      parameters: string[];
    }
  // Nothing was sent: these values are not on record
  | { status: 'incomplete'; missing: string[] }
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

    const parameters = resolveTemplateParams(entry, input.context);
    const missing = findMissingTemplateVariables(entry.name, parameters);

    if (missing.length > 0) {
      return { status: 'incomplete', missing };
    }

    // Read first: after the send, Meta's delivery status would arrive before
    // the message is saved
    const text = await this.getTemplateText(entry.name, parameters, apiToken);
    const result = await this.sendWithParameters(
      {
        recipient: input.recipient,
        templateName: entry.name,
        parameters,
        languageCode: input.languageCode,
      },
      apiToken,
    );

    return result.status === 'sent' && text !== null
      ? { ...result, text }
      : result;
  }

  // Meta keeps the approved wording. Null when it cannot be read, which must
  // not stop a send.
  async getTemplateText(
    templateName: string,
    parameters: string[],
    apiToken: string,
  ): Promise<string | null> {
    try {
      const workspaceId =
        await this.workspaceQueryService.getWorkspaceIdFromToken(apiToken);
      const { apiToken: whatsappApiToken, assetId } =
        await this.workspaceQueryService.getMetaWhatsappCredentials(
          workspaceId,
        );

      if (!whatsappApiToken || !assetId) {
        return null;
      }

      const response = await axios.get<{
        data?: Array<{
          name?: string;
          language?: string;
          components?: Array<{ type?: string; text?: string }>;
        }>;
      }>(
        `https://graph.facebook.com/${DEFAULT_WHATSAPP_GRAPH_VERSION}/${assetId}/message_templates`,
        {
          params: { name: templateName },
          headers: { Authorization: `Bearer ${whatsappApiToken}` },
          timeout: 5000,
        },
      );
      // Meta matches part of a name, and a template can have several languages
      const matches = (response.data?.data ?? []).filter(
        ({ name }) => name === templateName,
      );
      const template =
        matches.find(({ language }) => language === 'en') ?? matches[0];
      const body = template?.components?.find(
        ({ type }) => type === 'BODY',
      )?.text;

      return body ? renderTemplateBody(body, parameters) : null;
    } catch (error) {
      this.logger.warn(
        `Could not read the wording of WhatsApp template ${templateName}: ${
          error instanceof Error ? error.message : String(error)
        }`,
      );

      return null;
    }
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

      return { status: 'sent', messageId, parameters: input.parameters };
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
