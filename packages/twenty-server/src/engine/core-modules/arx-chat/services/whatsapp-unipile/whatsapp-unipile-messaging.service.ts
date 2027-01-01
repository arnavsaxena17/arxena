import { randomUUID } from 'crypto';

import axios from 'axios';
import FormData from 'form-data';
import * as fs from 'fs';
import {
  CandidateNode,
  ChatControlsObjType,
  ChatHistoryItem,
  Project,
  whatappUpdateMessageObjType
} from 'twenty-shared';
import { parsePhone, phonesFieldToE164, toWhatsappJid } from 'twenty-shared/utils';

import { isWhatsappSendSimulated } from 'src/engine/core-modules/arx-chat/utils/chat-simulation.util';
import { UNKNOWN_COUNTRY_REASON } from 'src/engine/core-modules/arx-chat/utils/missing-recipient.util';

import { FilterCandidates } from 'src/engine/core-modules/arx-chat/services/candidate-engagement/filter-candidates';
import { UpdateChat } from 'src/engine/core-modules/arx-chat/services/candidate-engagement/update-chat';
import { appendUnipileChatAttachments } from 'src/engine/core-modules/arx-chat/services/linkedin-unipile/utils/append-unipile-chat-attachments.util';
import { resolveWhatsappOutboundMessagesPerMinute, toWhatsappOutboundRateLimitJob } from 'src/engine/core-modules/arx-chat/services/whatsapp-unipile/whatsapp-outbound-rate-limit.util';
import { getRegisteredWhatsappOutboundRateLimiter } from 'src/engine/core-modules/arx-chat/services/whatsapp-unipile/whatsapp-outbound-rate-limiter.registry';
import { WhatsappOutboundRateLimiterService } from 'src/engine/core-modules/arx-chat/services/whatsapp-unipile/whatsapp-outbound-rate-limiter.service';
import { WorkspaceMemberUnipileService } from 'src/engine/core-modules/arx-chat/services/workspace-member-unipile.service';
import { normalizeWhatsAppOutboundMessage } from 'src/engine/core-modules/arx-chat/utils/whatsapp-message-format.util';
import { StaticGraphQLService } from 'src/engine/core-modules/graphql/static-graphql.service';
import { WorkspaceQueryService } from 'src/engine/core-modules/workspace-modifications/workspace-modifications.service';

export class WhatsappUnipileMessagingService {
  private baseUrl: string;
  private accessToken: string;

  constructor(
    private readonly workspaceQueryService: WorkspaceQueryService,
    private readonly staticGraphQLService: StaticGraphQLService,
    private readonly workspaceMemberUnipileService?: WorkspaceMemberUnipileService,
    private readonly whatsappOutboundRateLimiter?: WhatsappOutboundRateLimiterService,
    baseUrl?: string,
    accessToken?: string,
  ) {
    this.baseUrl = baseUrl || process.env.UNIPILE_API_URL || '';
    this.accessToken = accessToken || process.env.UNIPILE_ACCESS_TOKEN || '';
  }

  private resolveRateLimiter(): WhatsappOutboundRateLimiterService | undefined {
    return (
      this.whatsappOutboundRateLimiter ??
      getRegisteredWhatsappOutboundRateLimiter()
    );
  }

  private async applyOutboundRateLimit(
    accountId: string,
    candidateJob?: Project | null,
  ): Promise<void> {
    const rateLimiter = this.resolveRateLimiter();
    if (!rateLimiter) {
      return;
    }

    const messagesPerMinute = resolveWhatsappOutboundMessagesPerMinute(
      toWhatsappOutboundRateLimitJob(candidateJob),
    );
    await rateLimiter.waitForOutboundSlot(accountId, messagesPerMinute);
  }

  private async makeRequest<T>(
    endpoint: string,
    method: 'GET' | 'POST' | 'PUT' | 'DELETE' = 'GET',
    data?: any,
    isFormData: boolean = false,
  ): Promise<T> {
    const url = `${this.baseUrl}${endpoint}`;

    const headers: Record<string, string> = {
      'Accept': 'application/json',
      'X-API-KEY': this.accessToken,
    };

    if (!isFormData) {
      headers['Content-Type'] = 'application/json';
    }

    const config: any = {
      method,
      url,
      headers,
    };

    if (data) {
      if (isFormData) {
        config.data = data;
      } else {
        config.data = JSON.stringify(data);
      }
    }

    try {
      console.log('WhatsApp Unipile API request:', { url, method, headers: Object.keys(headers) });
      const response = await axios(config);
      return response.data;
    } catch (error: any) {
      console.error('WhatsApp Unipile API request failed:', error.response?.data || error.message);
      throw error;
    }
  }

  /**
   * Project.recruiterId is the workspace member id of the assigned recruiter (see WorkspaceMemberArxService).
   */
  private jobRecruiterAsWorkspaceMemberId(
    candidateJob: Project | undefined | null,
  ): string | null {
    const id = candidateJob?.recruiterId?.trim();
    return id || null;
  }

  /**
   * Resolve WhatsApp Unipile account id from workspace member profile.
   * Uses the job recruiter's (job creator) linked account first so outbound messages
   * match job ownership. Falls back to JWT workspaceMemberId only when the job has no
   * recruiterId (legacy rows / API-key-only flows).
   */
  private async resolveWhatsappUnipileAccountId(
    apiToken: string,
    candidateJob: Project | undefined | null,
  ): Promise<string | null> {
    if (!this.workspaceMemberUnipileService) {
      return null;
    }
    const workspaceId =
      await this.workspaceQueryService.getWorkspaceIdFromToken(apiToken);
    const jobRecruiterId = this.jobRecruiterAsWorkspaceMemberId(candidateJob);
    const workspaceMemberIdFromToken =
      await this.workspaceQueryService.getWorkspaceMemberIdFromToken(apiToken);
    const workspaceMemberId =
      jobRecruiterId ?? workspaceMemberIdFromToken;
    return this.workspaceMemberUnipileService.getWorkspaceMemberUnipileAccountId(
      workspaceMemberId,
      workspaceId,
      apiToken,
      'whatsapp',
    );
  }

  /**
   * Send a plain text WhatsApp message to a phone number for a job context
   * (org-chart outreach) without loading a full CandidateNode or chat history.
   */
  async sendTextToPhoneForJob(
    apiToken: string,
    candidateJob: Project,
    phone: string,
    message: string,
  ): Promise<{ status: 'success' | 'failed'; message?: string }> {
    try {
      const whatsappAccountId = await this.resolveWhatsappUnipileAccountId(
        apiToken,
        candidateJob,
      );
      if (!whatsappAccountId) {
        return {
          status: 'failed',
          message: 'WhatsApp Unipile account not configured',
        };
      }
      const trimmed = phone.trim();
      if (!trimmed) {
        return { status: 'failed', message: 'Phone number required' };
      }
      const phoneNumber = parsePhone(trimmed);
      if (!phoneNumber) {
        return { status: 'failed', message: UNKNOWN_COUNTRY_REASON };
      }
      const attendeeId = toWhatsappJid(phoneNumber);
      await this.sendMessage(
        whatsappAccountId,
        [attendeeId],
        normalizeWhatsAppOutboundMessage(message),
        undefined,
        candidateJob,
      );
      return { status: 'success' };
    } catch (error) {
      console.error('sendTextToPhoneForJob failed:', error);
      return {
        status: 'failed',
        message:
          error instanceof Error ? error.message : 'Error sending WhatsApp message',
      };
    }
  }

  /**
   * Send a plain text WhatsApp message to a phone number without a job
   * context (e.g. ICP outreach). Resolves the Unipile account from the JWT's
   * workspace member.
   */
  async sendTextToPhoneForMember(
    apiToken: string,
    phone: string,
    message: string,
  ): Promise<{ status: 'success' | 'failed'; message?: string }> {
    try {
      const whatsappAccountId = await this.resolveWhatsappUnipileAccountId(
        apiToken,
        null,
      );
      if (!whatsappAccountId) {
        return {
          status: 'failed',
          message: 'WhatsApp Unipile account not configured',
        };
      }
      const trimmed = phone.trim();
      if (!trimmed) {
        return { status: 'failed', message: 'Phone number required' };
      }
      const phoneNumber = parsePhone(trimmed);
      if (!phoneNumber) {
        return { status: 'failed', message: UNKNOWN_COUNTRY_REASON };
      }
      const attendeeId = toWhatsappJid(phoneNumber);
      await this.sendMessage(
        whatsappAccountId,
        [attendeeId],
        normalizeWhatsAppOutboundMessage(message),
        undefined,
        null,
      );
      return { status: 'success' };
    } catch (error) {
      console.error('sendTextToPhoneForMember failed:', error);
      return {
        status: 'failed',
        message:
          error instanceof Error ? error.message : 'Error sending WhatsApp message',
      };
    }
  }

  /**
   * Send a WhatsApp message via Unipile
   */
  async sendMessage(
    accountId: string,
    attendeesIds: string[],
    message: string,
    attachments?: any[],
    candidateJob?: Project | null,
  ): Promise<any> {
    if (attendeesIds.some((attendeeId) => isWhatsappSendSimulated(attendeeId))) {
      return { message_id: `sim_${randomUUID()}` };
    }

    await this.applyOutboundRateLimit(accountId, candidateJob);

    const formData = new FormData();

    formData.append('account_id', accountId);
    formData.append('attendees_ids', attendeesIds.join(','));
    formData.append('text', message);

    if (attachments && attachments.length > 0) {
      const hasBuffers = attachments.some(
        (attachment) =>
          typeof attachment === 'object' &&
          attachment !== null &&
          Buffer.isBuffer(
            (attachment as { fileBuffer?: unknown }).fileBuffer,
          ),
      );

      if (hasBuffers) {
        appendUnipileChatAttachments(formData, attachments);
      } else {
        formData.append('attachments', JSON.stringify(attachments));
      }
    }

    console.log('Sending WhatsApp message via Unipile API in sendMessage:', {
      accountId,
      attendeesIds,
      message,
      messageLength: message.length,
    });

    return this.makeRequest('/api/v1/chats', 'POST', formData, true);
  }

  async sendWhatsappMessageVIAUnipileAPI(
    whatappUpdateMessageObj: whatappUpdateMessageObjType,
    candidate: CandidateNode,
    candidateJob: Project,
    mostRecentMessageArr: ChatHistoryItem[],
    chatControl: ChatControlsObjType,
    apiToken: string,
  ): Promise<{ status: 'success' | 'failed'; message?: string }> {

    try {
      if (!candidate) {
        console.log('Candidate node not found, cannot proceed with sending the message');
        return { status: 'failed', message: 'Candidate node not found' };
      }

      const whatsappAccountId = await this.resolveWhatsappUnipileAccountId(
        apiToken,
        candidateJob,
      );

      if (!whatsappAccountId) {
        console.log(
          'WhatsApp Unipile account ID not found on workspace member profile (auth token or job recruiter)',
        );
        return { status: 'failed', message: 'WhatsApp Unipile account not configured' };
      }

      const phones = candidate?.people?.phones;
      const phoneNumber = phonesFieldToE164(phones);

      if (!phoneNumber) {
        return {
          status: 'failed',
          message: phones?.primaryPhoneNumber
            ? UNKNOWN_COUNTRY_REASON
            : 'Phone number not found for candidate',
        };
      }

      const attendeeId = toWhatsappJid(phoneNumber);

      const messageText = normalizeWhatsAppOutboundMessage(
        whatappUpdateMessageObj.messages[0].content ?? '',
      );

      console.log('Sending WhatsApp message via Unipile API in sendWhatsappMessageVIAUnipileAPI:', {
        accountId: whatsappAccountId,
        attendeeId,
        message: messageText,
      });

      // Send message
      const result = await this.sendMessage(
        whatsappAccountId,
        [attendeeId],
        messageText,
        undefined,
        candidateJob,
      );

      if (result) {
        // Update chat history
        const whatappUpdateMessageObjAfterUpdate = await new FilterCandidates(
          this.workspaceQueryService,
          this.staticGraphQLService,
        ).updateChatHistoryObjCreateChatMessageObj(
          `whatsapp_unipile_${Date.now()}`,
          candidate,
          mostRecentMessageArr,
          chatControl,
          apiToken,
        );

        await new UpdateChat(
          this.workspaceQueryService,
          this.staticGraphQLService,
        ).updateCandidateEngagementDataInTable(
          candidate,
          whatappUpdateMessageObjAfterUpdate,
          apiToken,
        );

        const updateCandidateStatusObj = await new UpdateChat(
          this.workspaceQueryService,
          this.staticGraphQLService,
        ).updateCandidateEngagementStatus(
          candidate,
          whatappUpdateMessageObj,
          apiToken,
        );
      }

      return { status: 'success' };
    } catch (error) {
      console.error('Error sending WhatsApp message via Unipile API:', error);
      return { status: 'failed', message: 'Error sending WhatsApp message' };
    }
  }

  /**
   * Send WhatsApp attachment message
   */
  async sendWhatsappAttachmentMessage(
    attachmentMessage: {
      phoneNumberTo: string;
      phoneNumberFrom: string;
      fileData: {
        fileName: string;
        filePath: string;
        mimetype: string;
        fileBuffer?: any;
      };
      message?: string;
    },
    candidate: CandidateNode,
    candidateJob: Project,
    apiToken: string,
  ): Promise<{ status: 'success' | 'failed'; message?: string }> {
    try {
      console.log('Sending WhatsApp attachment message via Unipile:', attachmentMessage);

      const whatsappAccountId = await this.resolveWhatsappUnipileAccountId(
        apiToken,
        candidateJob,
      );

      if (!whatsappAccountId) {
        console.log(
          'WhatsApp Unipile account ID not found on workspace member profile (auth token or job recruiter)',
        );
        return { status: 'failed', message: 'WhatsApp Unipile account not configured' };
      }

      const phones = candidate?.people?.phones;
      const phoneNumber = phonesFieldToE164(phones);

      if (!phoneNumber) {
        return {
          status: 'failed',
          message: phones?.primaryPhoneNumber
            ? UNKNOWN_COUNTRY_REASON
            : 'Phone number not found for candidate',
        };
      }

      const attendeeId = toWhatsappJid(phoneNumber);

      if (isWhatsappSendSimulated(attendeeId)) {
        return { status: 'success' };
      }

      const messageText = attachmentMessage.message ||
        `Sharing JD with you`;

      // Create FormData for attachment
      const formData = new FormData();

      formData.append('account_id', whatsappAccountId);
      formData.append('attendees_ids', attendeeId);
      formData.append('text', messageText);

      // Add the file attachment
      let fileBuffer = attachmentMessage.fileData.fileBuffer;
      if (!fileBuffer && attachmentMessage.fileData.filePath) {
        // Read file from path if buffer not provided
        try {
          fileBuffer = await fs.promises.readFile(attachmentMessage.fileData.filePath);
        } catch (error) {
          console.error('Error reading file from path:', error);
          return { status: 'failed', message: 'Failed to read file from path' };
        }
      }

      if (fileBuffer) {
        formData.append('attachments', fileBuffer, {
          filename: attachmentMessage.fileData.fileName,
          contentType: attachmentMessage.fileData.mimetype,
        });
      }

      console.log('Sending WhatsApp message with attachment via Unipile:', {
        accountId: whatsappAccountId,
        attendeeId,
        message: messageText,
        fileName: attachmentMessage.fileData.fileName,
      });

      await this.applyOutboundRateLimit(whatsappAccountId, candidateJob);

      // Send message with attachment
      const response = await this.makeRequest('/api/v1/chats', 'POST', formData, true);

      console.log('WhatsApp attachment message sent successfully via Unipile:', response);
      return { status: 'success' };
    } catch (error: any) {
      console.error('WhatsApp attachment message failed via Unipile:', error.response?.data || error.message);
      return {
        status: 'failed',
        message: error.response?.data?.detail || error.message
      };
    }
  }
}

