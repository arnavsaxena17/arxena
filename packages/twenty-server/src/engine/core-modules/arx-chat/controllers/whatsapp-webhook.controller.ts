import { Body, Controller, Get, HttpException, HttpStatus, Logger, Post, Req, Res, UseGuards } from '@nestjs/common';
import { randomUUID } from 'crypto';
import { InjectDataSource } from '@nestjs/typeorm';
import { InjectRepository } from '@nestjs/typeorm';
import { isUUID } from 'class-validator';
import { DataSource, Repository } from 'typeorm';

import { WhatsappWebhookSignatureGuard } from 'src/engine/core-modules/arx-chat/guards/whatsapp-webhook-signature.guard';
import { WorkflowFormWhatsappDecisionService } from 'src/engine/core-modules/arx-chat/services/workflow-approval/workflow-form-whatsapp-decision.service';
import { VoiceCallService } from 'src/engine/core-modules/arx-chat/services/voice-call/voice-call.service';
import { CandidateLaneInboundService } from 'src/engine/core-modules/arx-chat/services/candidate-engagement/candidate-lane-inbound.service';
import { ClosedCandidateInboundService } from 'src/engine/core-modules/arx-chat/services/candidate-engagement/closed-candidate-inbound.service';
import { IncomingWhatsappMessages } from 'src/engine/core-modules/arx-chat/services/whatsapp-api/incoming-messages';
import { WhatsappReengagementService } from 'src/engine/core-modules/arx-chat/services/whatsapp-api/facebook-whatsapp/whatsapp-reengagement.service';
import { CandidateChatSimulatorService } from 'src/engine/core-modules/arx-chat/services/candidate-chat-simulator.service';
import { WhatsappReadReceiptService } from 'src/engine/core-modules/arx-chat/services/whatsapp-api/whatsapp-read-receipt.service';
import {
  WHATSAPP_WEBHOOK_PROCESSOR_NAME,
  type WhatsappWebhookJobData,
} from 'src/engine/core-modules/arx-chat/types/whatsapp-webhook-job.types';
import {
  describeChatKillSwitch,
  isChatKilled,
} from 'src/engine/core-modules/arx-chat/utils/chat-kill-switch.util';
import { OutreachInboundReplyWindowService } from 'src/engine/core-modules/outreach-command/jobs/outreach-inbound-reply-window.job';
import { StaticGraphQLService } from 'src/engine/core-modules/graphql/static-graphql.service';
import { InjectMessageQueue } from 'src/engine/core-modules/message-queue/decorators/message-queue.decorator';
import { MessageQueue } from 'src/engine/core-modules/message-queue/message-queue.constants';
import { MessageQueueService } from 'src/engine/core-modules/message-queue/services/message-queue.service';
import { WhatsappMediaStorageService } from 'src/engine/core-modules/whatsapp-media/services/whatsapp-media-storage.service';
import { WorkspaceQueryService } from 'src/engine/core-modules/workspace-modifications/workspace-modifications.service';
import { WhatsappAgentService } from 'src/engine/core-modules/whatsapp-agent/whatsapp-agent.service';
import { WhatsappCloudSenderService } from 'src/engine/core-modules/whatsapp-agent/whatsapp-cloud-sender.service';
import { ClientAgentService } from 'src/engine/core-modules/client-agent/client-agent.service';
import {
  isChatSimulationContextActive,
  runInChatSimulation,
} from 'src/engine/core-modules/whatsapp-agent/whatsapp-simulation-context';
import {
  isChatSimulationEnabled,
  LAB_MEDIA_ID_PREFIX,
} from 'src/engine/core-modules/arx-chat/utils/chat-simulation.util';
import { WhatsappLeadIntakeService } from 'src/engine/core-modules/whatsapp-agent/whatsapp-lead-intake.service';
import { UserWorkspaceEntity } from 'src/engine/core-modules/user-workspace/user-workspace.entity';
import { getWorkspaceSchemaName } from 'src/engine/workspace-datasource/utils/get-workspace-schema-name.util';

@Controller('webhook')
export class WhatsappWebhook {
  private readonly logger = new Logger(WhatsappWebhook.name);

  constructor(
    private readonly workspaceQueryService: WorkspaceQueryService,
    private readonly staticGraphQLService: StaticGraphQLService,
    private readonly voiceCallService: VoiceCallService,
    private readonly whatsappMediaStorageService: WhatsappMediaStorageService,
    private readonly workflowFormWhatsappDecisionService: WorkflowFormWhatsappDecisionService,
    private readonly whatsappAgentService: WhatsappAgentService,
    private readonly whatsappCloudSenderService: WhatsappCloudSenderService,
    private readonly clientAgentService: ClientAgentService,
    private readonly whatsappReadReceiptService: WhatsappReadReceiptService,
    private readonly whatsappReengagementService: WhatsappReengagementService,
    private readonly candidateLaneInboundService: CandidateLaneInboundService,
    private readonly candidateChatSimulatorService: CandidateChatSimulatorService,
    @InjectDataSource() private readonly dataSource: DataSource,
    @InjectRepository(UserWorkspaceEntity)
    private readonly userWorkspaceRepository: Repository<UserWorkspaceEntity>,
    @InjectMessageQueue(MessageQueue.whatsappWebhookQueue)
    private readonly webhookQueueService: MessageQueueService,
    @InjectMessageQueue(MessageQueue.engagedCandidateProcessingQueue)
    private readonly messageQueueService?: MessageQueueService,
    private readonly gtmInboundReplyWindowService?: OutreachInboundReplyWindowService,
    private readonly whatsappLeadIntakeService?: WhatsappLeadIntakeService,
    private readonly closedCandidateInboundService?: ClosedCandidateInboundService,
  ) {}

  // Resume pending FORM steps from Official WhatsApp Flow / quick-reply
  private async tryHandleWorkflowFormDecision(
    message: Record<string, unknown> | undefined,
  ): Promise<boolean> {
    if (!message || typeof message !== 'object') {
      return false;
    }

    const interactive = message.interactive as
      | {
          type?: string;
          button_reply?: { id?: string; payload?: string };
          nfm_reply?: { response_json?: string; name?: string };
        }
      | undefined;

    if (!interactive) {
      // Template quick-reply may also arrive as type=button
      if (message.type === 'button') {
        const button = message.button as { payload?: string } | undefined;
        const payload = button?.payload;

        if (typeof payload === 'string') {
          return this.workflowFormWhatsappDecisionService.handleButtonPayload(
            payload,
          );
        }
      }

      return false;
    }

    if (interactive.type === 'button_reply' || interactive.type === 'button') {
      const payload =
        interactive.button_reply?.id ?? interactive.button_reply?.payload;

      if (typeof payload === 'string') {
        return this.workflowFormWhatsappDecisionService.handleButtonPayload(
          payload,
        );
      }
    }

    if (interactive.type === 'nfm_reply') {
      const responseJson = interactive.nfm_reply?.response_json;

      if (typeof responseJson === 'string') {
        return this.workflowFormWhatsappDecisionService.handleFlowResponseJson(
          responseJson,
        );
      }
    }

    return false;
  }

  // Readout so the switch state can be confirmed without SSH.
  @Get('chat-kill-switch')
  getChatKillSwitch(@Res() response: any) {
    response.status(200).json(describeChatKillSwitch());
  }

  @Get()
  findAll(@Req() request: any, @Res() response: any) {
    console.log('-------------- New Request GET --------------');
    const mode = request.query['hub.mode'];
    const token = request.query['hub.verify_token'];
    const challenge = request.query['hub.challenge'];

    console.log('Mode:', mode);
    console.log('token:', token);
    console.log('challenge:', challenge);
    console.log('-------------- New Request GET --------------');
    console.log('Headers:' + JSON.stringify(request.headers, null, 3));
    console.log('Body:' + JSON.stringify(request.body, null, 3));

    // Check if a token and mode is in the query string of the request
    if (mode && token) {
      // Check the mode and token sent is correct
      if (mode === 'subscribe' && token === '12345') {
        // Respond with the challenge token from the request
        console.log('WEBHOOK_VERIFIED');
        response.status(200).send(challenge);
      } else {
        console.log('Responding with 403 Forbidden');
        // Respond with '403 Forbidden' if verify tokens do not match
        response.sendStatus(403);
      }
    } else {
      console.log('Replying Thank you.');
      response.json({ message: 'Thank you for the message' });
    }
  }

  // The lab calls create() directly, so the guard only sees real HTTP requests
  @Post()
  @UseGuards(WhatsappWebhookSignatureGuard)
  async create(@Req() request: any, @Res() response: any) {
    console.log('-------------- New Request POST --------------');
    // console.log('Headers:' + JSON.stringify(request.headers, null, 3));
    console.log(
      'Body from POST REQUEST:' + JSON.stringify(request.body, null, 3),
    );
    // const apiToken = request.headers.authorization.split(' ')[1];

    // Inbound kill switch: ACK 200 so Meta does not retry-storm us, but drop
    // the message without processing it.
    if (isChatKilled('inbound')) {
      this.logger.warn(
        'CHAT_KILL_SWITCH=inbound: dropping inbound WhatsApp webhook',
      );
      response.sendStatus(200);

      return;
    }

    const payload = request.body;

    // The lab waits for the turn, and its context does not reach the worker
    if (isChatSimulationContextActive()) {
      await this.processWebhook(payload);
      response.sendStatus(200);

      return;
    }

    // Saved in Redis before the ack, so a restart cannot lose it. Without the
    // ack, Meta sends it again.
    try {
      await this.webhookQueueService.add<WhatsappWebhookJobData>(
        WHATSAPP_WEBHOOK_PROCESSOR_NAME,
        { payload },
        { retryLimit: 3 },
      );
    } catch (error) {
      this.logger.error('Could not queue WhatsApp webhook', error as Error);
      response.sendStatus(500);

      return;
    }

    response.sendStatus(200);
  }

  async processWebhook(requestBody: any): Promise<void> {
    try {
      const userMessageBodyFrom =
        requestBody?.entry[0]?.changes[0]?.value?.messages[0]?.from || '';

      console.log('UserMessageBodyFrom::', userMessageBodyFrom);
      if (userMessageBodyFrom === '1234567890') {
        console.log(
          'This is a cron test to check if the connection exists or not',
        );

        return;
      }
    } catch (error) {
      console.log('Incoming message could be utility messages:');
    }

    const change = requestBody?.entry?.[0]?.changes?.[0];
    const value = change?.value;
    const webhookField = change?.field;
    const calls = value?.calls;

    // Flow DRAFT/PUBLISHED status webhooks have field=flows and no messages
    if (webhookField === 'flows') {
      this.logger.log(
        `Ignoring WhatsApp flow status webhook: ${value?.event ?? 'unknown'}`,
      );

      return;
    }

    if (Array.isArray(calls) && calls.length > 0) {
      const apiToken =
        (process.env.WHATSAPP_BUSINESS_WEBHOOK_API_TOKEN as string) || null;
      const phoneNumberId = value?.metadata?.phone_number_id;
      for (const call of calls) {
        try {
          await this.voiceCallService.handleWhatsAppBusinessCallEvent(
            {
              phone_number_id: phoneNumberId,
              from: call.from ?? call.caller_id,
              id: call.id,
              timestamp: call.timestamp,
              type: call.type,
              status: call.status,
              duration_seconds: call.duration_seconds ?? call.duration,
            },
            apiToken,
          );
        } catch (err) {
          console.error('WhatsApp webhook call event handling error:', err);
        }
      }
    }

    const hasMessages =
      Array.isArray(value?.messages) && value.messages.length > 0;
    const hasStatuses =
      Array.isArray(value?.statuses) && value.statuses.length > 0;

    // The agent number is shared by the Ask-AI recruiter lane and the candidate
    // lane, and the same phone can be a recruiter, a client and a candidate.
    // An open candidate conversation owns the inbound message, so the recruiter
    // lane never answers a candidate with a signup link.
    const phoneNumberId = value?.metadata?.phone_number_id as
      | string
      | undefined;
    const isAgentNumber =
      this.whatsappAgentService.isAgentNumber(phoneNumberId);
    const inboundSenderPhone = hasMessages
      ? (value?.messages?.[0]?.from as string | undefined)
      : (value?.statuses?.[0]?.recipient_id as string | undefined);
    const inboundText = hasMessages
      ? (value?.messages?.[0]?.text?.body as string | undefined)
      : undefined;
    const inboundProjectId = hasMessages
      ? (value?.messages?.[0] as { context?: { projectId?: string } } | undefined)?.context?.projectId
      : undefined;
    const inboundLane =
      isAgentNumber && hasMessages
        ? await this.candidateLaneInboundService
            .resolveLaneForInbound({
              phoneNumber: inboundSenderPhone,
              phoneNumberId,
              text: inboundText,
              replyToMessageId: value?.messages?.[0]?.context?.id,
              ...(inboundProjectId ? { projectId: inboundProjectId } : {}),
              ...(isChatSimulationContextActive()
                ? { scanAllWorkspaces: true }
                : {}),
            })
            .catch((error) => {
              // A lookup failure must not drop the message: fall back to the
              // recruiter lane, which is the behaviour before this check existed.
              this.logger.error(
                'Candidate lane inbound lookup failed',
                error as Error,
              );

              return 'recruiter' as const;
            })
        : 'recruiter';

    // Blue ticks: at once for the recruiter's assistant. Candidates and clients
    // get them when the reply is sent, or after a few minutes without one.
    // Dispatched, not awaited, so it never delays the reply.
    if (hasMessages && !isChatSimulationContextActive()) {
      const inboundReference = {
        phoneNumberId,
        messageId: value?.messages?.[0]?.id as string | undefined,
      };

      if (isAgentNumber && inboundLane === 'recruiter') {
        void this.whatsappReadReceiptService.markInboundAsRead(
          inboundReference,
        );
      } else {
        void this.whatsappReadReceiptService
          .scheduleMarkInboundAsRead(inboundReference)
          .catch((error) => {
            this.logger.error(
              'Could not schedule WhatsApp read receipt',
              error as Error,
            );
          });
      }
    }

    // Statuses carry the wamid of the sent message, not the sender's phone, so
    // the row that owns the wamid decides the lane.
    const statusBelongsToCandidateLane =
      isAgentNumber &&
      hasStatuses &&
      !hasMessages &&
      (await this.candidateLaneInboundService
        .isCandidateLaneMessageId({
          externalMessageId: value?.statuses?.[0]?.id as string | undefined,
          phoneNumberId,
        })
        .catch((error) => {
          this.logger.error(
            'Candidate lane status lookup failed',
            error as Error,
          );

          return false;
        }));

    // Ask-AI agent lane
    if (
      hasMessages &&
      !isChatKilled('agent') &&
      isAgentNumber &&
      inboundLane === 'recruiter'
    ) {
      await this.whatsappAgentService.handleInbound(value).catch((error) => {
        this.logger.error('WhatsApp agent inbound failed', error as Error);
      });

      return;
    }

    // Client lane: the client agent only sees the client's own projects and
    // shared candidates.
    if (
      hasMessages &&
      !isChatKilled('agent') &&
      isAgentNumber &&
      inboundLane === 'client'
    ) {
      const message = value?.messages?.[0];
      const fromPhone = message?.from ?? '';
      const phoneE164 = `+${fromPhone.replace(/\D/g, '')}`;
      const projectId = (message as { context?: { projectId?: string } } | undefined)?.context?.projectId ?? null;

      await this.clientAgentService
        .handleInbound({ message, phoneE164, fromPhone, projectId })
        .catch((error) => {
          this.logger.error('WhatsApp client inbound failed', error as Error);
        });

      return;
    }

    // A candidate whose chat is closed: a fixed status answer and an alert to
    // the recruiter
    if (
      hasMessages &&
      !isChatKilled('agent') &&
      isAgentNumber &&
      inboundLane === 'closed_candidate' &&
      this.closedCandidateInboundService
    ) {
      await this.closedCandidateInboundService
        .handleInbound({
          message: value.messages[0],
          phoneNumber: inboundSenderPhone,
          phoneNumberId,
          scanAllWorkspaces: isChatSimulationContextActive(),
        })
        .catch((error) => {
          this.logger.error('Closed candidate inbound failed', error as Error);
        });

      return;
    }

    // A3: statuses for messages the agent number sent. They carry no
    // candidate, so they must not reach the candidate path below. Candidate
    // lane sends share the number, so their statuses fall through.
    if (
      hasStatuses &&
      !hasMessages &&
      isAgentNumber &&
      !statusBelongsToCandidateLane
    ) {
      await this.whatsappAgentService.handleStatuses(value).catch((error) => {
        this.logger.error(
          'WhatsApp agent status update failed',
          error as Error,
        );
      });

      return;
    }

    if (!hasMessages && !hasStatuses) {
      return;
    }

    // An error here fails the job, and the queue tries it again
    const inboundMessage = value?.messages?.[0];

    const handledAsWorkflowForm =
      await this.tryHandleWorkflowFormDecision(inboundMessage);

    if (handledAsWorkflowForm) {
      this.logger.log('Handled inbound WhatsApp as workflow form decision');

      return;
    }

    await new IncomingWhatsappMessages(
      this.workspaceQueryService,
      this.staticGraphQLService,
      this.messageQueueService,
      this.whatsappMediaStorageService,
      this.gtmInboundReplyWindowService,
      undefined,
      undefined,
      this.whatsappReengagementService,
    ).receiveIncomingMessagesFromFacebook(requestBody, inboundMessage);
  }

  // Dev-only and unauthenticated like the rest of the lab, so it also needs the
  // simulation flag: a tunnel to a normal dev server cannot wipe a chat.
  @Post('lab/reset-candidate')
  async labResetCandidate(
    @Body() body: { workspaceId?: unknown; candidateId?: unknown },
  ) {
    if (!isChatSimulationEnabled()) {
      throw new HttpException('Not found', HttpStatus.NOT_FOUND);
    }

    const { workspaceId, candidateId } = body ?? {};

    if (!isUUID(workspaceId) || !isUUID(candidateId)) {
      throw new HttpException(
        'workspaceId and candidateId are required',
        HttpStatus.BAD_REQUEST,
      );
    }

    return this.candidateChatSimulatorService.resetCandidateChat({
      workspaceId: workspaceId as string,
      candidateId: candidateId as string,
    });
  }

  // Conversation Lab: dev-only, unauthenticated. The lab is the transport, so
  // there is no run id and no workspace id: the phone number decides the lane
  // from how it is tied up in the workspace (candidate, client, recruiter) or
  // falls through to lead intake for an unknown number.
  @Post('lab/inbound')
  async labInbound(
    @Body()
    body: {
      fromPhone?: unknown;
      message?: unknown;
      document?: { filename?: unknown; mimeType?: unknown; caption?: unknown };
    },
  ) {
    if (process.env.NODE_ENV === 'production') {
      throw new HttpException('Not found', HttpStatus.NOT_FOUND);
    }

    const fromPhone =
      typeof body?.fromPhone === 'string'
        ? body.fromPhone.replace(/\D/g, '')
        : '';
    const message = typeof body?.message === 'string' ? body.message.trim() : '';
    const documentFilename =
      typeof body?.document?.filename === 'string'
        ? body.document.filename.trim()
        : '';
    const documentMimeType =
      typeof body?.document?.mimeType === 'string' &&
      body.document.mimeType.trim().length > 0
        ? body.document.mimeType.trim()
        : 'application/pdf';
    const documentCaption =
      typeof body?.document?.caption === 'string'
        ? body.document.caption.trim()
        : '';

    if (fromPhone.length < 10 || (!message && !documentFilename)) {
      throw new HttpException(
        'fromPhone and message (or document) are required',
        HttpStatus.BAD_REQUEST,
      );
    }

    const phoneNumberId = this.whatsappCloudSenderService.getAgentPhoneNumberId();
    if (!phoneNumberId) {
      throw new HttpException(
        'WhatsApp agent number is not configured',
        HttpStatus.SERVICE_UNAVAILABLE,
      );
    }

    const messageId = `lab_in_${randomUUID()}`;
    const inboundMessage = documentFilename
      ? {
          from: fromPhone,
          id: messageId,
          timestamp: `${Math.floor(Date.now() / 1000)}`,
          type: 'document',
          document: {
            id: `${LAB_MEDIA_ID_PREFIX}${randomUUID()}`,
            filename: documentFilename,
            mime_type: documentMimeType,
            ...(documentCaption ? { caption: documentCaption } : {}),
          },
        }
      : {
          from: fromPhone,
          id: messageId,
          timestamp: `${Math.floor(Date.now() / 1000)}`,
          type: 'text',
          text: { body: message },
        };
    const payload = {
      object: 'whatsapp_business_account',
      entry: [
        {
          changes: [
            {
              field: 'messages',
              value: {
                messaging_product: 'whatsapp',
                metadata: { display_phone_number: '', phone_number_id: phoneNumberId },
                contacts: [{ profile: { name: 'Conversation Lab' }, wa_id: fromPhone }],
                messages: [inboundMessage],
              },
            },
          ],
        },
      ],
    };
    let statusCode = HttpStatus.OK;
    const fakeResponse = {
      sendStatus: (status: number) => {
        statusCode = status;
        return fakeResponse;
      },
      status: (status: number) => {
        statusCode = status;
        return fakeResponse;
      },
      json: () => fakeResponse,
      send: () => fakeResponse,
    };

    await runInChatSimulation(
      async () => {
        await this.create({ body: payload, headers: {} }, fakeResponse);
      },
      { phone: fromPhone },
    );

    if (statusCode >= 400) {
      throw new HttpException('WhatsApp inbound simulation failed', statusCode);
    }

    return { messageId, status: 'accepted' };
  }

  // The lab reads the same rows the lanes write: workspace chatMessage rows
  // (agent_/client_/candidate) plus the core lead transcript for an unknown
  // number. No run id: the phone number is the key.
  @Get('lab/transcript')
  async labTranscript(@Req() request: any) {
    if (process.env.NODE_ENV === 'production') {
      throw new HttpException('Not found', HttpStatus.NOT_FOUND);
    }

    const phone = String(request.query?.phone ?? '').replace(/\D/g, '');
    if (phone.length < 10) {
      throw new HttpException('phone is required', HttpStatus.BAD_REQUEST);
    }

    const needle = phone.slice(-10);
    const workspaceRows = await this.workspaceQueryService.executeQueryAcrossWorkspaces(
      async (workspaceId, dataSourceSchema) => {
        const rows = (await this.workspaceQueryService.executeWorkspaceRawQuery(
          `SELECT id, message, name, "typeOfMessage", "externalMessageId",
                  "phoneFrom", "phoneTo", "createdAt", channel
           FROM ${dataSourceSchema}."_chatMessage"
           WHERE "deletedAt" IS NULL
             AND (
               "candidateId" IN (
                 SELECT c.id FROM ${dataSourceSchema}."_candidate" c
                 JOIN ${dataSourceSchema}.person p ON p.id = c."peopleId"
                 WHERE p."phonesPrimaryPhoneNumber" ILIKE $1
               )
               OR "clientContactId" IN (
                 SELECT cc.id FROM ${dataSourceSchema}."_clientContact" cc
                 JOIN ${dataSourceSchema}.person p ON p.id = cc."personId"
                 WHERE p."phonesPrimaryPhoneNumber" ILIKE $1
               )
               OR (
                 "typeOfMessage" IN ('agent_in', 'agent_out')
                 AND ("phoneFrom" ILIKE $1 OR "phoneTo" ILIKE $1)
               )
               OR (
                 "recruiterId" IN (
                   SELECT wm.id FROM ${dataSourceSchema}."workspaceMember" wm
                   WHERE wm."phoneNumber" ILIKE $1
                 )
                 AND (
                   channel = 'EMAIL'
                   OR "typeOfMessage" IN ('email_out', 'calendar_out')
                 )
               )
             )
           ORDER BY "createdAt" DESC
           LIMIT 200`,
          [`%${needle}%`],
          workspaceId,
        )) as Array<Record<string, unknown>>;

        return rows.length > 0 ? { workspaceId, rows } : null;
      },
      { requiredTable: '_chatMessage', stopOnFirstResult: false },
    );

    const messages: Array<{
      id: unknown;
      source: string;
      workspaceId: string | null;
      message: unknown;
      name: unknown;
      typeOfMessage: unknown;
      externalMessageId: unknown;
      phoneFrom: unknown;
      phoneTo: unknown;
      channel: unknown;
      createdAt: unknown;
    }> = [];

    for (const entry of workspaceRows) {
      if (!entry) continue;
      for (const row of entry.rows) {
        messages.push({
          id: row.id,
          source: 'workspace',
          workspaceId: entry.workspaceId,
          message: row.message,
          name: row.name,
          typeOfMessage: row.typeOfMessage,
          externalMessageId: row.externalMessageId,
          phoneFrom: row.phoneFrom,
          phoneTo: row.phoneTo,
          channel: row.channel ?? null,
          createdAt: row.createdAt,
        });
      }
    }

    const leadMessages = this.whatsappLeadIntakeService
      ? await this.whatsappLeadIntakeService.getLeadTranscript(`+${phone}`)
      : [];

    for (const leadMessage of leadMessages) {
      messages.push({
        id: leadMessage.id,
        source: 'lead',
        workspaceId: null,
        message: leadMessage.body,
        name: leadMessage.direction === 'in' ? 'Lead' : 'Agent',
        typeOfMessage: leadMessage.direction === 'in' ? 'lead_in' : 'lead_out',
        externalMessageId: leadMessage.externalMessageId,
        phoneFrom: leadMessage.direction === 'in' ? `+${phone}` : '',
        phoneTo: leadMessage.direction === 'in' ? '' : `+${phone}`,
        channel: 'WHATSAPP',
        createdAt: leadMessage.createdAt,
      });
    }

    messages.sort(
      (a, b) =>
        new Date(a.createdAt as string).getTime() -
        new Date(b.createdAt as string).getTime(),
    );

    return { messages };
  }

  // Unclassified numbers: unknown numbers that have written in but are not
  // tied to a workspace yet.
  @Get('lab/leads')
  async labLeads() {
    if (process.env.NODE_ENV === 'production') {
      throw new HttpException('Not found', HttpStatus.NOT_FOUND);
    }

    const leads = this.whatsappLeadIntakeService
      ? await this.whatsappLeadIntakeService.listUnclassifiedLeads()
      : [];

    return { leads };
  }
}
