import { Injectable, Optional } from '@nestjs/common';
import axios from 'axios';
import fs from 'fs';
import mime from 'mime-types';
import path from 'path';
import { FilterCandidates } from 'src/engine/core-modules/arx-chat/services/candidate-engagement/filter-candidates';
import { UpdateChat } from 'src/engine/core-modules/arx-chat/services/candidate-engagement/update-chat';
import { ExtSockWhatsappMessageProcessor } from 'src/engine/core-modules/arx-chat/services/ext-sock-whatsapp/ext-sock-whatsapp-message-process';
import { LinkedinUnipileMessagingService } from 'src/engine/core-modules/arx-chat/services/linkedin-unipile/linkedin-unipile-messaging.service';
import { WorkspaceMemberArxService } from 'src/engine/core-modules/arx-chat/services/workspace-member-arx.service';
import { SendEmailFunctionality } from 'src/engine/core-modules/arx-chat/utils/send-gmail';
import { BaileysWhatsappAPI } from 'src/engine/core-modules/arx-chat/services/whatsapp-api/baileys/callBaileys';
import { FacebookWhatsappChatApi } from 'src/engine/core-modules/arx-chat/services/whatsapp-api/facebook-whatsapp/facebook-whatsapp-api';
import { WhatsappOutboundRateLimiterService } from 'src/engine/core-modules/arx-chat/services/whatsapp-unipile/whatsapp-outbound-rate-limiter.service';
import { WhatsappUnipileMessagingService } from 'src/engine/core-modules/arx-chat/services/whatsapp-unipile/whatsapp-unipile-messaging.service';
import { WorkspaceMemberUnipileService } from 'src/engine/core-modules/arx-chat/services/workspace-member-unipile.service';
import {
  type CandidateChatSendOutcome,
  DO_NOT_RESPOND_REASON,
  isDoNotRespondReply,
} from 'src/engine/core-modules/arx-chat/utils/candidate-chat-send-outcome.util';
import { isChatKilled } from 'src/engine/core-modules/arx-chat/utils/chat-kill-switch.util';
import { isChatSimulationEnabled } from 'src/engine/core-modules/arx-chat/utils/chat-simulation.util';
import {
  MessagingChannel,
  messagingChannelEquals,
  toMessagingChannelTransportKey,
} from 'src/engine/core-modules/arx-chat/utils/messaging-channel.util';
import { StaticGraphQLService } from 'src/engine/core-modules/graphql/static-graphql.service';
import { WorkspaceQueryService } from 'src/engine/core-modules/workspace-modifications/workspace-modifications.service';
import {
  Attachment,
  AttachmentMessageObject,
  CandidateNode,
  ChatControlsObjType,
  ChatHistoryItem,
  getAttachmentDownloadUrl,
  isCandidateFlagTrue,
  Project,
  whatappUpdateMessageObjType,
  workspaceMemberDisplayName,
  workspaceMemberEmail,
} from 'twenty-shared';
import { v4 as uuidv4 } from 'uuid';

@Injectable()
export class MessagingControls {
  constructor(
    private readonly workspaceQueryService: WorkspaceQueryService,
    private readonly staticGraphQLService: StaticGraphQLService,
    private readonly workspaceMemberUnipileService?: WorkspaceMemberUnipileService,
    @Optional()
    private readonly whatsappOutboundRateLimiter?: WhatsappOutboundRateLimiterService,
  ) {}

  private createWhatsappUnipileMessagingService(): WhatsappUnipileMessagingService {
    return new WhatsappUnipileMessagingService(
      this.workspaceQueryService,
      this.staticGraphQLService,
      this.workspaceMemberUnipileService,
      this.whatsappOutboundRateLimiter,
    );
  }

  /**
   * Simulation counterpart to a real send: writes the outbound row through the
   * same path a delivered message uses, so chat history, chat counts and the
   * candidate drawer all see it, then returns success without a provider call.
   */
  private async captureSimulatedOutboundMessage(
    whatappUpdateMessageObj: whatappUpdateMessageObjType,
    candidate: CandidateNode | undefined,
    apiToken: string,
  ): Promise<{ status: 'success' | 'failed'; message?: string }> {
    if (!candidate?.id) {
      return { status: 'failed', message: 'Candidate not found' };
    }

    const content =
      whatappUpdateMessageObj.messages[0]?.content ||
      whatappUpdateMessageObj.messages[0]?.text ||
      '';

    if (!String(content).trim()) {
      return { status: 'failed', message: 'Message text is empty' };
    }

    try {
      const simulatedObj: whatappUpdateMessageObjType = {
        ...whatappUpdateMessageObj,
        id: uuidv4(),
        whatsappDeliveryStatus: 'sent',
        externalMessageId: `simulated_out_${uuidv4()}`,
      };

      await UpdateChat.create(
        this.workspaceQueryService,
        this.staticGraphQLService,
      ).updateCandidateEngagementDataInTable(
        candidate,
        simulatedObj,
        apiToken,
        true,
      );

      console.log(
        'CHAT_SIMULATION: captured outbound message for candidate',
        candidate.id,
      );

      return { status: 'success' };
    } catch (error) {
      const msg =
        error instanceof Error
          ? error.message
          : 'Error capturing simulated message';

      console.log('Error in captureSimulatedOutboundMessage:', error);

      return { status: 'failed', message: msg };
    }
  }

  /**
   * Writes a failed outbound row to WhatsApp message history so the candidate chat drawer
   * shows the attempt and reason after refresh (skips engagement side-effects).
   */
  private async persistFailedOutboundChatMessage(
    candidate: CandidateNode | undefined,
    whatappUpdateMessageObj: whatappUpdateMessageObjType,
    apiToken: string,
    failureReason: string,
  ): Promise<void> {
    if (!candidate?.id) {
      return;
    }
    const attempted =
      whatappUpdateMessageObj.messages[0]?.content ||
      whatappUpdateMessageObj.messages[0]?.text ||
      '';
    if (!String(attempted).trim()) {
      return;
    }
    const reason = failureReason?.trim() || 'Send failed';
    try {
      const updateChat = UpdateChat.create(
        this.workspaceQueryService,
        this.staticGraphQLService,
      );
      const failedObj: whatappUpdateMessageObjType = {
        ...whatappUpdateMessageObj,
        id: uuidv4(),
        messages: [
          {
            content: `${String(attempted).trim()}\n\n— Send failed: ${reason}`,
          },
        ],
        whatsappDeliveryStatus: 'failed',
        externalMessageId: `send_failed_${uuidv4()}`,
      };
      await updateChat.updateCandidateEngagementDataInTable(
        candidate,
        failedObj,
        apiToken,
        true,
      );
    } catch (err) {
      console.error('persistFailedOutboundChatMessage:', err);
    }
  }

  private async failSendAndPersist(
    candidate: CandidateNode | undefined,
    whatappUpdateMessageObj: whatappUpdateMessageObjType,
    apiToken: string,
    detail: string | undefined,
    fallbackUserMessage: string,
  ): Promise<{ status: 'failed'; message: string }> {
    const message = detail?.trim() ? detail.trim() : fallbackUserMessage;
    await this.persistFailedOutboundChatMessage(
      candidate,
      whatappUpdateMessageObj,
      apiToken,
      message,
    );
    return { status: 'failed', message };
  }
  async sendWhatsappMessageToCandidate(
    messageText: string,
    candidate: CandidateNode,
    candidateJob: Project,
    mostRecentMessageArr: ChatHistoryItem[],
    functionSource: string,
    chatControl: ChatControlsObjType,
    apiToken: string,
    isChatEnabled?: boolean,
  ): Promise<CandidateChatSendOutcome> {
    try {
      console.log(
        'Called sendWhatsappMessage ToCandidate to send message via any whatsapp api::',
        functionSource,
        'message text::',
        messageText,
      );

      if (
        mostRecentMessageArr[0].role != 'system' &&
        mostRecentMessageArr.length == 1
      ) {
        console.log(
          'Found a single sneaky message #DONTRESPOND# which is coming out:: ',
          messageText,
        );

        return { sent: false, reason: DO_NOT_RESPOND_REASON };
      }

      console.log(
        'Going to create whatsaappupdatemessage obj for message text::',
        messageText,
      );

      // const candidateNode = personNode?.candidates?.edges?.find(
      //   (edge) => edge.node.project.id == candidateJob.id,
      // )?.node;

      if (!candidate) {
        console.log(
          'Candidate node not found, cannot proceed with sending the message',
        );

        return { sent: false, reason: 'Candidate not found' };
      }

      const whatappUpdateMessageObj = await new FilterCandidates(
        this.workspaceQueryService,
        this.staticGraphQLService,
      ).updateChatHistoryObjCreateChatMessageObj(
        'sendWhatsappMessageToCandidateMulti',
        candidate,
        mostRecentMessageArr,
        chatControl,
        apiToken,
      );

      const saveDontRespondMessages =
        process.env.SAVE_DONTRESPOND_MESSAGES !== 'false';

      if (
        !whatappUpdateMessageObj ||
        (!saveDontRespondMessages &&
          (whatappUpdateMessageObj.messages[0].content?.includes(
            '#DONTRESPOND#',
          ) ||
            whatappUpdateMessageObj.messages[0].content?.includes(
              'DONTRESPOND',
            )))
      ) {
        console.log(
          'Found a #DONTRESPOND# message and SAVE_DONTRESPOND_MESSAGES is false, so not saving or sending any message',
        );

        return { sent: false, reason: DO_NOT_RESPOND_REASON };
      }

      if (
        (!messageText || messageText == '') &&
        (!whatappUpdateMessageObj.messages[0].content ||
          whatappUpdateMessageObj.messages[0].content == '')
      ) {
        console.log('Message text is empty, so not sending any message');
        console.log('Current messageText::', messageText);
        console.log(
          'Current whatappUpdateMessageObj.messages[0].content::',
          whatappUpdateMessageObj.messages[0].content,
        );

        return { sent: false, reason: 'The candidate chat produced no message.' };
      }

      if (whatappUpdateMessageObj.messages[0].content || messageText) {
        if (
          process.env.WHATSAPP_ENABLED === 'true' &&
          (isChatEnabled === undefined || isChatEnabled)
        ) {
          const result = await this.sendWhatsappMessage(
            whatappUpdateMessageObj,
            candidate,
            candidateJob,
            mostRecentMessageArr,
            chatControl,
            apiToken,
          );

          return result.status === 'success'
            ? { sent: true }
            : { sent: false, reason: result.message };
        } else {
          console.log(
            'Whatsapp is not enabled, so not sending message:',
            whatappUpdateMessageObj.messages[0].content,
          );

          return {
            sent: false,
            reason: 'Outbound chat is disabled for this workspace.',
          };
        }
      }

      return { sent: false, reason: 'The candidate chat produced no message.' };
    } catch (error) {
      console.log('Error in sendWhatsappMessageToCandidate:', error);

      return {
        sent: false,
        reason:
          error instanceof Error
            ? error.message
            : 'Error sending WhatsApp message',
      };
    }
  }

  private async getMessagingChannelAndWhatsappKey(
    candidate: CandidateNode,
    apiToken: string,
    channelOverride?: string,
  ): Promise<{ messagingChannel: string; whatsapp_key: string }> {
    const workspaceId =
      await this.workspaceQueryService.getWorkspaceIdFromToken(apiToken);

    let whatsapp_key: string | null = 'whatsapp-official';

    whatsapp_key = await this.workspaceQueryService.getWorkspaceApiKey(
      workspaceId,
      'whatsapp_key',
    );

    if (whatsapp_key) {
      console.log(
        'whatsapp_key in getMessagingChannel AndWhatsappKey ::',
        whatsapp_key,
      );
    } else {
      console.log('No valid whatsapp API selected');
    }

    const messagingChannel =
      channelOverride ||
      candidate?.messagingChannel ||
      MessagingChannel.WHATSAPP_OFFICIAL;
    console.log(
      'messagingChannel in getMessagingChannel AndWhatsappKey ::',
      messagingChannel,
    );

    whatsapp_key =
      toMessagingChannelTransportKey(messagingChannel) ?? 'whatsapp-official';
    console.log(
      'whatsapp_key in getMessagingChannel And WhatsappKey ::',
      whatsapp_key,
    );

    return { messagingChannel, whatsapp_key };
  }

  async sendWhatsappMessage(
    whatappUpdateMessageObj: whatappUpdateMessageObjType,
    candidate: CandidateNode,
    candidateJob: Project,
    mostRecentMessageArr: ChatHistoryItem[],
    chatControl: ChatControlsObjType,
    apiToken: string,
    channelOverride?: string,
  ): Promise<{
    status: 'success' | 'failed';
    message?: string;
    // Nothing was sent, and nothing failed: the reply was suppressed on purpose
    suppressed?: boolean;
  }> {
    try {
      // Single outbound kill switch: covers every channel below (official,
      // Baileys, ext-sock, Unipile, LinkedIn, email).
      if (isChatKilled('outbound')) {
        console.log(
          'CHAT_KILL_SWITCH=outbound: skipping outbound chat message send',
        );

        return { status: 'success', suppressed: true };
      }

      if (isDoNotRespondReply(whatappUpdateMessageObj.messages[0]?.content)) {
        console.log(
          'Found a #DONTRESPOND# message in STAGE 2, so not sending any message',
        );

        return {
          status: 'success',
          suppressed: true,
          message: DO_NOT_RESPOND_REASON,
        };
      }

      // Simulation: record the outbound row and stop before any provider call,
      // so a scripted conversation leaves a full transcript in chatMessage.
      if (isChatSimulationEnabled()) {
        return this.captureSimulatedOutboundMessage(
          whatappUpdateMessageObj,
          candidate,
          apiToken,
        );
      }

      const { messagingChannel, whatsapp_key } =
        await this.getMessagingChannelAndWhatsappKey(
          candidate,
          apiToken,
          channelOverride,
        );

      console.log(
        'whatsapp_key in sendWhatsappMessage :::',
        whatsapp_key,
        'personNode.candidates.edges[0].node.messagingChannel::',
        candidate.messagingChannel,
      );

      console.log('whatsapp_key in sendWhatsappMessage :::', whatsapp_key);
      if (whatsapp_key === 'whatsapp-official') {
        await new FacebookWhatsappChatApi(
          this.workspaceQueryService,
          this.staticGraphQLService,
        ).sendWhatsappMessageVIAFacebookAPI(
          whatappUpdateMessageObj,
          candidate,
          candidateJob,
          mostRecentMessageArr,
          chatControl,
          apiToken,
        );
        return { status: 'success' };
      } else if (whatsapp_key === 'baileys') {
        const response = await new BaileysWhatsappAPI(
          this.workspaceQueryService,
          this.staticGraphQLService,
        ).sendWhatsappMessageVIABaileysAPI(
          whatappUpdateMessageObj,
          candidate,
          candidateJob,
          mostRecentMessageArr,
          chatControl,
          apiToken,
        );

        if (response?.status === 'failed') {
          return this.failSendAndPersist(
            candidate,
            whatappUpdateMessageObj,
            apiToken,
            response.message,
            'Failed to send message via Baileys',
          );
        }
        return { status: 'success' };
      } else if (whatsapp_key === 'whatsapp-web') {
        await new ExtSockWhatsappMessageProcessor(
          this.workspaceQueryService,
          this.staticGraphQLService,
        ).sendWhatsappMessageVIAExtSockWhatsappAPI(
          whatappUpdateMessageObj,
          candidate,
          candidateJob,
          mostRecentMessageArr,
          chatControl,
          apiToken,
        );
        return { status: 'success' };
      } else if (
        messagingChannelEquals(whatsapp_key, MessagingChannel.LINKEDIN_CONNECT)
      ) {
        const response = await new LinkedinUnipileMessagingService(
          this.workspaceQueryService,
          this.staticGraphQLService,
          undefined,
          undefined,
          this.workspaceMemberUnipileService,
        ).sendLinkedinMessageVIAUnipileAPI(
          whatappUpdateMessageObj,
          candidate,
          candidateJob,
          mostRecentMessageArr,
          chatControl,
          apiToken,
        );

        if (response?.status === 'failed') {
          return this.failSendAndPersist(
            candidate,
            whatappUpdateMessageObj,
            apiToken,
            response.message,
            'Failed to send message via LinkedIn Unipile',
          );
        }

        return { status: 'success' };
      } else if (whatsapp_key === 'linkedin-inmail') {
        const response = await new LinkedinUnipileMessagingService(
          this.workspaceQueryService,
          this.staticGraphQLService,
          undefined,
          undefined,
          this.workspaceMemberUnipileService,
        ).sendLinkedinInMailVIAUnipileAPI(
          whatappUpdateMessageObj,
          candidate,
          candidateJob,
          mostRecentMessageArr,
          chatControl,
          apiToken,
        );

        if (response?.status === 'failed') {
          return this.failSendAndPersist(
            candidate,
            whatappUpdateMessageObj,
            apiToken,
            response.message,
            'Failed to send InMail via LinkedIn Unipile',
          );
        }
        return { status: 'success' };
      } else if (whatsapp_key === 'whatsapp-unipile') {
        const response =
          await this.createWhatsappUnipileMessagingService().sendWhatsappMessageVIAUnipileAPI(
            whatappUpdateMessageObj,
            candidate,
            candidateJob,
            mostRecentMessageArr,
            chatControl,
            apiToken,
          );

        if (response?.status === 'failed') {
          return this.failSendAndPersist(
            candidate,
            whatappUpdateMessageObj,
            apiToken,
            response.message,
            'Failed to send message via WhatsApp Unipile',
          );
        }
        return { status: 'success' };
      } else if (messagingChannelEquals(whatsapp_key, MessagingChannel.EMAIL)) {
        const response = await this.sendEmailToCandidate(
          whatappUpdateMessageObj,
          candidate,
          candidateJob,
          apiToken,
        );

        if (response.status === 'failed') {
          return this.failSendAndPersist(
            candidate,
            whatappUpdateMessageObj,
            apiToken,
            response.message,
            'Failed to send email',
          );
        }

        // Email has no Unipile chat thread, so write the transcript row here.
        await UpdateChat.create(
          this.workspaceQueryService,
          this.staticGraphQLService,
        ).updateCandidateEngagementDataInTable(
          candidate,
          whatappUpdateMessageObj,
          apiToken,
          true,
        );
        return { status: 'success' };
      } else {
        console.log('No valid whatsapp API selected');
        return this.failSendAndPersist(
          candidate,
          whatappUpdateMessageObj,
          apiToken,
          'No valid WhatsApp API selected',
          'No valid WhatsApp API selected',
        );
      }
    } catch (error) {
      console.log('Error in sendWhatsappMessage:', error);
      const msg =
        error instanceof Error
          ? error.message
          : 'Error sending WhatsApp message';
      await this.persistFailedOutboundChatMessage(
        candidate,
        whatappUpdateMessageObj,
        apiToken,
        msg,
      );
      return { status: 'failed', message: msg };
    }
  }

  /**
   * Send a chat message to a candidate by candidate ID.
   * Fetches candidate details, builds message payload, and sends via the appropriate channel (WhatsApp/LinkedIn).
   */
  async sendMessageToCandidateById(
    candidateId: string,
    messageToSend: string,
    apiToken: string,
    channelOverride?: string,
  ): Promise<{ status: 'success' | 'failed'; message?: string }> {
    const candidateNode: CandidateNode | undefined = await new FilterCandidates(
      this.workspaceQueryService,
      this.staticGraphQLService,
    ).getCandidateDetailsById(candidateId, apiToken);

    if (!candidateNode) {
      return { status: 'failed', message: 'Candidate not found' };
    }

    // The candidate lane owns the transcript. A direct send must not revive a
    // stopped chat or message someone who opted out, whatever called it.
    if (isCandidateFlagTrue(candidateNode, 'stopChat')) {
      return {
        status: 'failed',
        message: 'The candidate chat is stopped; resume it before sending.',
      };
    }

    const candidateJob = candidateNode?.project as Project;
    const workspaceMember = await new WorkspaceMemberArxService(
      this.staticGraphQLService,
    ).getByProject(candidateJob, apiToken);
    if (!workspaceMember) {
      throw new Error('Workspace member not found for job');
    }

    const candidateChatHistory =
      candidateNode?.chatMessages?.edges[0]?.node?.messageObj || [];
    const chatControl: ChatControlsObjType = {
      chatControlType: 'startChat',
    };

    const effectiveChannel = channelOverride || candidateNode?.messagingChannel;
    const candidatePrimaryPhone =
      candidateNode?.people?.phones?.primaryPhoneNumber ?? '';
    let messageTo: string =
      candidatePrimaryPhone.length === 10
        ? '91' + candidatePrimaryPhone
        : candidatePrimaryPhone;
    if (
      messagingChannelEquals(
        effectiveChannel,
        MessagingChannel.LINKEDIN_CONNECT,
      )
    ) {
      messageTo = candidateNode?.people?.linkedinLink?.primaryLinkUrl ?? '';
    } else if (
      messagingChannelEquals(effectiveChannel, MessagingChannel.EMAIL)
    ) {
      messageTo = candidateNode?.people?.emails?.primaryEmail ?? '';
    } else {
      messageTo =
        candidatePrimaryPhone.length === 10
          ? '91' + candidatePrimaryPhone
          : candidatePrimaryPhone;
    }

    const whatappUpdateMessageObj: whatappUpdateMessageObjType = {
      id: uuidv4(),
      candidateProfile: candidateNode,
      candidateFirstName: candidateNode?.name || '',
      phoneNumberFrom: workspaceMember.phoneNumber,
      whatsappMessageType: candidateNode?.whatsappProvider || 'application03',
      phoneNumberTo: messageTo,
      messages: [{ content: messageToSend }],
      messageType: 'botMessage',
      messageObj: candidateChatHistory,
      lastEngagementChatControl: chatControl.chatControlType,
      whatsappDeliveryStatus: 'created',
      externalMessageId: 'startChat',
      typeOfMessage: effectiveChannel || 'baileys',
    };

    return this.sendWhatsappMessage(
      whatappUpdateMessageObj,
      candidateNode,
      candidateJob,
      candidateChatHistory,
      chatControl,
      apiToken,
      channelOverride,
    );
  }

  // Email has no chat thread in Unipile: send through the same Gmail path the
  // drawer's "send-mail" flow uses, and keep the transcript row the caller writes.
  private async sendEmailToCandidate(
    whatappUpdateMessageObj: whatappUpdateMessageObjType,
    candidate: CandidateNode,
    candidateJob: Project,
    apiToken: string,
  ): Promise<{ status: 'success' | 'failed'; message?: string }> {
    const personEmail = candidate?.people?.emails?.primaryEmail ?? '';
    if (!personEmail) {
      return { status: 'failed', message: 'Candidate has no email address' };
    }

    const workspaceMember = await new WorkspaceMemberArxService(
      this.staticGraphQLService,
    ).getByProject(candidateJob, apiToken);
    const senderEmail = workspaceMemberEmail(workspaceMember);
    if (!senderEmail) {
      return { status: 'failed', message: 'Sender has no email connected' };
    }

    const body =
      whatappUpdateMessageObj.messages[0]?.content ||
      whatappUpdateMessageObj.messages[0]?.text ||
      '';
    if (!body.trim()) {
      return { status: 'failed', message: 'Message is empty' };
    }

    const response = await new SendEmailFunctionality().sendEmailFunction(
      {
        sendEmailFrom: senderEmail,
        sendEmailNameFrom: workspaceMemberDisplayName(workspaceMember),
        sendEmailTo: personEmail,
        subject: `Message from ${workspaceMemberDisplayName(workspaceMember) || 'your recruiter'}`,
        message: body,
      },
      apiToken,
    );

    const failed =
      typeof response === 'object' &&
      response !== null &&
      'error' in response &&
      (response as { error?: unknown }).error;

    return failed
      ? { status: 'failed', message: String(failed) }
      : { status: 'success' };
  }

  async sendAttachmentMessageOnWhatsapp(
    attachmentMessage: AttachmentMessageObject,
    candidate: CandidateNode,
    candidateJob: Project,
    chatControl: ChatControlsObjType,
    apiToken: string,
  ) {
    if (isChatKilled('outbound')) {
      console.log(
        'CHAT_KILL_SWITCH=outbound: skipping outbound attachment send',
      );

      return;
    }

    console.log(
      'attachmentMessage received to send attachment:',
      attachmentMessage,
    );

    const { messagingChannel, whatsapp_key } =
      await this.getMessagingChannelAndWhatsappKey(candidate, apiToken);

    console.log(
      'messagingChannel in sendAttachmentMessageOnWhatsapp ::',
      messagingChannel,
    );
    console.log(
      'whatsapp_key in sendAttachmentMessageOnWhatsapp ::',
      whatsapp_key,
    );
    if (whatsapp_key === 'whatsapp-official') {
      await new FacebookWhatsappChatApi(
        this.workspaceQueryService,
        this.staticGraphQLService,
      ).uploadAndSendFileToWhatsApp(
        attachmentMessage,
        candidate,
        candidateJob,
        chatControl,
        apiToken,
      );
    } else if (whatsapp_key === 'whatsapp-web') {
      await this.sendAttachmentExtSockWhatsapp(
        attachmentMessage,
        candidate,
        candidateJob,
        chatControl,
        apiToken,
      );
    } else if (whatsapp_key === 'baileys') {
      await new BaileysWhatsappAPI(
        this.workspaceQueryService,
        this.staticGraphQLService,
      ).sendAttachmentMessageViaBaileys(
        attachmentMessage,
        candidate,
        candidateJob,
        apiToken,
      );
    } else if (
      messagingChannelEquals(whatsapp_key, MessagingChannel.LINKEDIN_CONNECT)
    ) {
      await new LinkedinUnipileMessagingService(
        this.workspaceQueryService,
        this.staticGraphQLService,
        undefined,
        undefined,
        this.workspaceMemberUnipileService,
      ).sendLinkedinAttachmentMessage(
        attachmentMessage,
        candidate,
        candidateJob,
        apiToken,
      );
    } else if (whatsapp_key === 'linkedin-inmail') {
      await new LinkedinUnipileMessagingService(
        this.workspaceQueryService,
        this.staticGraphQLService,
        undefined,
        undefined,
        this.workspaceMemberUnipileService,
      ).sendLinkedinInMailAttachmentMessage(
        attachmentMessage,
        candidate,
        candidateJob,
        apiToken,
      );
    } else if (whatsapp_key === 'whatsapp-unipile') {
      const response =
        await this.createWhatsappUnipileMessagingService().sendWhatsappAttachmentMessage(
          attachmentMessage,
          candidate,
          candidateJob,
          apiToken,
        );

      if (response?.status === 'failed') {
        return {
          status: 'failed',
          message:
            response.message?.trim() ||
            'Failed to send attachment via WhatsApp Unipile',
        };
      }
      return { status: 'success' };
    }
  }

  async sendJDViaWhatsapp(
    candidate: CandidateNode,
    candidateJob: Project,
    attachment: Attachment,
    chatControl: ChatControlsObjType,
    apiToken: string,
  ) {
    if (isChatKilled('outbound')) {
      console.log('CHAT_KILL_SWITCH=outbound: skipping outbound JD send');

      return;
    }

    const downloadUrl = getAttachmentDownloadUrl(attachment);
    if (!downloadUrl) {
      console.log(
        'There is no attachment attached, cannot proceed with sending the JD to the candidate',
      );
      return;
    }

    const name = attachment.name || 'attachment.pdf';
    const projectIdForPath =
      (attachment as { targetProjectId?: string | null }).targetProjectId ??
      attachment.projectId ??
      candidateJob.id;
    const localFilePath = path.join(
      process.cwd(),
      '.attachments',
      projectIdForPath,
      `${candidate.id}_${name}`,
    );

    console.log('Attachment download URL::', downloadUrl);
    console.log('This is attachment name:', name);
    console.log('This is localFile Path:', localFilePath);

    let fileBuffer: Buffer;

    try {
      console.log('url:', downloadUrl, 'name:', name);
      console.log('localFilePath:', localFilePath);
      const fileData = await axios({
        url: downloadUrl,
        method: 'GET',
        responseType: 'arraybuffer',
      });
      if (!fileData?.data) {
        throw new Error('No data found in the file');
      }
      fileBuffer = Buffer.from(fileData.data);
      await fs.promises.mkdir(path.dirname(localFilePath), { recursive: true });
      await fs.promises.writeFile(localFilePath, new Uint8Array(fileBuffer));
      console.log('File has been saved!');
    } catch (error) {
      console.log('Error in downloading the file:', error);
      return;
    }

    const workspaceMember = await new WorkspaceMemberArxService(
      this.staticGraphQLService,
    ).getByProject(candidateJob, apiToken);
    if (!workspaceMember) {
      throw new Error('Workspace member not found for job');
    }

    let phoneNumberTo: string;
    let phoneNumberFrom: string;

    if (
      messagingChannelEquals(
        candidate.messagingChannel,
        MessagingChannel.LINKEDIN_CONNECT,
      )
    ) {
      phoneNumberTo = candidate.people?.linkedinLink?.primaryLinkUrl ?? '';
      phoneNumberFrom = workspaceMember.linkedinUrl || '';
    } else if (candidate?.people?.phones?.primaryPhoneNumber) {
      phoneNumberTo =
        candidate.people.phones.primaryPhoneNumber.length == 10
          ? '91' + candidate.people.phones.primaryPhoneNumber
          : candidate.people.phones.primaryPhoneNumber;
      phoneNumberFrom = workspaceMember.phoneNumber;
    } else {
      console.warn('No phone number found for candidate, using empty string');
      phoneNumberTo = '';
      phoneNumberFrom = workspaceMember.phoneNumber || '';
    }

    const attachmentMessageObj: AttachmentMessageObject = {
      phoneNumberTo,
      phoneNumberFrom,
      fullPath: downloadUrl,
      fileData: {
        fileName: name,
        filePath: localFilePath,
        mimetype: mime.lookup(name) || 'application/octet-stream',
        fileBuffer: fileBuffer as unknown as string,
      },
    };

    try {
      await this.sendAttachmentMessageOnWhatsapp(
        attachmentMessageObj,
        candidate,
        candidateJob,
        chatControl,
        apiToken,
      );
    } finally {
      try {
        await fs.promises.unlink(localFilePath);
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'ENOENT') {
          console.log('Error cleaning up temporary attachment file:', error);
        }
      }
    }
  }

  async sendAttachmentExtSockWhatsapp(
    attachmentMessage: AttachmentMessageObject,
    candidate: CandidateNode,
    candidateJob: Project,
    chatControl: ChatControlsObjType,
    apiToken: string,
  ) {
    console.log('Going to send attachment to ext-sock-whatsapp');
    const messagingChannel = candidate.messagingChannel;
    console.log(
      'messagingChannel for sending attachment to ext-sock-whatsapp',
      messagingChannel,
    );
    if (
      messagingChannelEquals(messagingChannel, MessagingChannel.WHATSAPP_WEB)
    ) {
      try {
        console.log(
          'attachmentMessage for sending attachment to ext-sock-whatsapp',
          attachmentMessage,
        );
        const arxenaSiteBaseUrl =
          process.env.ARXENA_SITE_BASE_URL || 'http://localhost:5050';

        // Read the file from the local path
        const fileBuffer = await fs.promises.readFile(
          attachmentMessage.fileData.filePath,
        );

        // Create form data
        const formData = new FormData();

        // Add extension_id to form data - extract from apiToken or add as needed
        // formData.append('extension_id', 'YOUR_EXTENSION_ID'); // You'll need to get this value
        // @ts-expect-error
        formData.append(
          'file',
          new Blob([fileBuffer]),
          attachmentMessage.fileData.fileName,
        );

        console.log('attachmentMessage:', attachmentMessage);
        console.log(
          'attachmentMessage phoneNumberTo:',
          attachmentMessage.phoneNumberTo,
        );
        console.log(
          'attachmentMessage phoneNumberFrom:',
          attachmentMessage.phoneNumberFrom,
        );
        formData.append('phoneNumberTo', attachmentMessage.phoneNumberTo);
        formData.append('phoneNumberFrom', attachmentMessage.phoneNumberFrom);
        formData.append('candidate', JSON.stringify(candidate));
        formData.append('candidateJob', JSON.stringify(candidateJob));
        formData.append('chatControl', JSON.stringify(chatControl));
        formData.append('apiToken', apiToken);

        const response = await axios.post(
          `${arxenaSiteBaseUrl}/upload_attachment`,
          formData,
          {
            headers: {
              'Content-Type': 'multipart/form-data',
              Authorization: `Bearer ${apiToken}`,
            },
          },
        );

        console.log('Attachment sent to ext-sock-whatsapp:', response.data);
      } catch (error) {
        console.error('Error sending attachment to ext-sock-whatsapp:', error);
        throw error; // Re-throw to handle at higher level if needed
      }
    }
  }
}
