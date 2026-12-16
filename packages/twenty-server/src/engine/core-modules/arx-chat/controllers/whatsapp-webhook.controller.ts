import { Body, Controller, Get, HttpException, HttpStatus, Logger, Post, Req, Res, UseGuards } from '@nestjs/common';
import { randomUUID } from 'crypto';
import { InjectDataSource } from '@nestjs/typeorm';
import { InjectRepository } from '@nestjs/typeorm';
import { DataSource, Repository } from 'typeorm';

import { WorkflowFormWhatsappDecisionService } from 'src/engine/core-modules/arx-chat/services/workflow-approval/workflow-form-whatsapp-decision.service';
import { VoiceCallService } from 'src/engine/core-modules/arx-chat/services/voice-call/voice-call.service';
import { CandidateLaneInboundService } from 'src/engine/core-modules/arx-chat/services/candidate-engagement/candidate-lane-inbound.service';
import { IncomingWhatsappMessages } from 'src/engine/core-modules/arx-chat/services/whatsapp-api/incoming-messages';
import { WhatsappReengagementService } from 'src/engine/core-modules/arx-chat/services/whatsapp-api/facebook-whatsapp/whatsapp-reengagement.service';
import { WhatsappReadReceiptService } from 'src/engine/core-modules/arx-chat/services/whatsapp-api/whatsapp-read-receipt.service';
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
import { ClientAgentService } from 'src/engine/core-modules/client-agent/client-agent.service';
import {
  isWhatsappSimulationActive,
  runInWhatsappSimulation,
} from 'src/engine/core-modules/whatsapp-agent/whatsapp-simulation-context';
import { JwtAuthGuard } from 'src/engine/guards/jwt-auth.guard';
import { NoPermissionGuard } from 'src/engine/guards/no-permission.guard';
import { WorkspaceAuthGuard } from 'src/engine/guards/workspace-auth.guard';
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
    private readonly clientAgentService: ClientAgentService,
    private readonly whatsappReadReceiptService: WhatsappReadReceiptService,
    private readonly whatsappReengagementService: WhatsappReengagementService,
    private readonly candidateLaneInboundService: CandidateLaneInboundService,
    @InjectDataSource() private readonly dataSource: DataSource,
    @InjectRepository(UserWorkspaceEntity)
    private readonly userWorkspaceRepository: Repository<UserWorkspaceEntity>,
    @InjectMessageQueue(MessageQueue.engagedCandidateProcessingQueue)
    private readonly messageQueueService?: MessageQueueService,
    private readonly gtmInboundReplyWindowService?: OutreachInboundReplyWindowService,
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

  @Post()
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

    const requestBody = request.body;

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
      response.sendStatus(200);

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

    const markInboundAsRead = () =>
      this.whatsappReadReceiptService.markInboundAsRead({
        phoneNumberId: value?.metadata?.phone_number_id as string | undefined,
        messageId: value?.messages?.[0]?.id as string | undefined,
      });

    // Blue ticks before any processing starts. Dispatched, not awaited: the
    // receipt is bounded and best-effort, so it must never delay the webhook
    // ack or the message handling below.
    if (hasMessages && !isWhatsappSimulationActive()) {
      void markInboundAsRead();
    }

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
    const labWorkspaceId = isWhatsappSimulationActive()
      ? (value?.metadata?.lab_workspace_id as string | undefined)
      : undefined;

    const inboundLane =
      isAgentNumber && hasMessages
        ? await this.candidateLaneInboundService
            .resolveLaneForInbound({
              phoneNumber: inboundSenderPhone,
              phoneNumberId,
              text: inboundText,
              ...(inboundProjectId ? { projectId: inboundProjectId } : {}),
              ...(labWorkspaceId ? { workspaceId: labWorkspaceId } : {}),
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

    // Ask-AI agent lane: acknowledge immediately, then run the agent off the request path.
    if (
      hasMessages &&
      !isChatKilled('agent') &&
      isAgentNumber &&
      inboundLane === 'recruiter'
    ) {
      response.sendStatus(200);
      const processing = this.whatsappAgentService.handleInbound(value).catch((error) => {
        this.logger.error('WhatsApp agent inbound failed', error as Error);
      });
      if (isWhatsappSimulationActive()) await processing;

      return;
    }

    // Client lane: same ack-then-run shape, but the client agent only sees the
    // client's own projects and shared candidates.
    if (
      hasMessages &&
      !isChatKilled('agent') &&
      isAgentNumber &&
      inboundLane === 'client'
    ) {
      response.sendStatus(200);
      const message = value?.messages?.[0];
      const fromPhone = message?.from ?? '';
      const phoneE164 = `+${fromPhone.replace(/\D/g, '')}`;
      const projectId = (message as { context?: { projectId?: string } } | undefined)?.context?.projectId ?? null;

      const processing = this.clientAgentService
        .handleInbound({ message, phoneE164, fromPhone, projectId })
        .catch((error) => {
          this.logger.error('WhatsApp client inbound failed', error as Error);
        });
      if (isWhatsappSimulationActive()) await processing;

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
      response.sendStatus(200);
      void this.whatsappAgentService.handleStatuses(value).catch((error) => {
        this.logger.error(
          'WhatsApp agent status update failed',
          error as Error,
        );
      });

      return;
    }

    if (!hasMessages && !hasStatuses) {
      console.log('Response 200 sent to whatsapp webhook for message:');
      response.sendStatus(200);

      return;
    }

    try {
      const inboundMessage = value?.messages?.[0];

      const handledAsWorkflowForm =
        await this.tryHandleWorkflowFormDecision(inboundMessage);

      if (handledAsWorkflowForm) {
        this.logger.log('Handled inbound WhatsApp as workflow form decision');
        response.sendStatus(200);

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
    } catch (error) {
      this.logger.error('WhatsApp webhook message handling error', error);
    }
    console.log('Response 200 sent to whatsapp webhook for message:');
    response.sendStatus(200);
  }

  @Post('simulate-inbound')
  @UseGuards(JwtAuthGuard, WorkspaceAuthGuard, NoPermissionGuard)
  async simulateInbound(
    @Req() request: any,
    @Body() body: { projectId?: unknown; fromPhone?: unknown; message?: unknown },
  ) {
    if (process.env.NODE_ENV === 'production') {
      throw new HttpException('Not found', HttpStatus.NOT_FOUND);
    }

    const fromPhone = typeof body?.fromPhone === 'string' ? body.fromPhone.replace(/\D/g, '') : '';
    const message = typeof body?.message === 'string' ? body.message.trim() : '';
    const projectId = typeof body?.projectId === 'string' ? body.projectId.trim() : '';
    const workspaceId = request.workspaceId;
    if (fromPhone.length < 10 || !message || !projectId || !workspaceId) {
      throw new HttpException('projectId, fromPhone and message are required', HttpStatus.BAD_REQUEST);
    }

    await this.assertLabSender({ workspaceId, projectId, fromPhone, userWorkspaceId: request.userWorkspaceId });

    const phoneNumberId = this.whatsappAgentService.getAgentPhoneNumberId();
    if (!phoneNumberId) {
      throw new HttpException('WhatsApp agent number is not configured', HttpStatus.SERVICE_UNAVAILABLE);
    }

    const runId = randomUUID();
    const messageId = `lab_in_${runId}`;
    const payload = {
      object: 'whatsapp_business_account',
      entry: [{ changes: [{ field: 'messages', value: {
        messaging_product: 'whatsapp',
        metadata: { display_phone_number: '', phone_number_id: phoneNumberId, lab_workspace_id: workspaceId },
        contacts: [{ profile: { name: 'Conversation Lab' }, wa_id: fromPhone }],
        messages: [{ from: fromPhone, id: messageId, timestamp: `${Math.floor(Date.now() / 1000)}`, type: 'text', text: { body: message }, context: { projectId } }],
      } }] }],
    };
    let statusCode = HttpStatus.OK;
    const fakeResponse = {
      sendStatus: (status: number) => { statusCode = status; return fakeResponse; },
      status: (status: number) => { statusCode = status; return fakeResponse; },
      json: () => fakeResponse,
      send: () => fakeResponse,
    };

    await runInWhatsappSimulation(runId, async () => {
      await this.create({ body: payload, headers: request.headers }, fakeResponse);
    });

    if (statusCode >= 400) {
      throw new HttpException('WhatsApp inbound simulation failed', statusCode);
    }

    return { runId, messageId, status: 'accepted' };
  }

  @Get('simulate-inbound/:runId')
  @UseGuards(JwtAuthGuard, WorkspaceAuthGuard, NoPermissionGuard)
  async getSimulationMessages(@Req() request: any) {
    if (process.env.NODE_ENV === 'production') {
      throw new HttpException('Not found', HttpStatus.NOT_FOUND);
    }
    const runId = String(request.params?.runId ?? '').replace(/[^a-f0-9-]/gi, '');
    const workspaceId = request.workspaceId;
    if (!runId || !workspaceId) throw new HttpException('Invalid run id', HttpStatus.BAD_REQUEST);
    const schema = getWorkspaceSchemaName(workspaceId);
    const messages = await this.dataSource.query(
      `SELECT id, message, name, "typeOfMessage", "externalMessageId", "createdAt"
       FROM "${schema}"."_chatMessage"
       WHERE "deletedAt" IS NULL
         AND ("externalMessageId" = $1 OR "externalMessageId" LIKE $2)
       ORDER BY "createdAt" ASC`,
      [`lab_in_${runId}`, `lab_${runId}_%`],
    );
    return { messages };
  }

  private async assertLabSender({
    workspaceId,
    projectId,
    fromPhone,
    userWorkspaceId,
  }: {
    workspaceId: string;
    projectId: string;
    fromPhone: string;
    userWorkspaceId?: string;
  }) {
    const schema = getWorkspaceSchemaName(workspaceId);
    const needle = fromPhone.slice(-10);
    const projectRows = await this.dataSource.query(
      `SELECT p.id FROM "${schema}"."_project" p
       WHERE p.id = $1 AND p."deletedAt" IS NULL`,
      [projectId],
    );
    if (!projectRows.length) throw new HttpException('Project is outside this workspace', HttpStatus.NOT_FOUND);

    const contacts = await this.dataSource.query(
      `SELECT person."phonesPrimaryPhoneNumber" AS phone,
              person."phonesAdditionalPhones"::text AS additional
       FROM "${schema}"."_candidate" c
       JOIN "${schema}".person person ON person.id = c."peopleId"
       WHERE c."projectId" = $1 AND c."deletedAt" IS NULL
       UNION ALL
       SELECT person."phonesPrimaryPhoneNumber" AS phone,
              person."phonesAdditionalPhones"::text AS additional
       FROM "${schema}"."_clientContact" cc
       JOIN "${schema}".person person ON person.id = cc."personId"
       WHERE cc."deletedAt" IS NULL AND (
         cc."projectId" = $1 OR EXISTS (
           SELECT 1 FROM "${schema}"."_project" p
           WHERE p.id = $1 AND p."primaryClientContactId" = cc.id
         )
       )`,
      [projectId],
    );
    const matchesProjectContact = contacts.some((contact: { phone?: string; additional?: string }) =>
      `${contact.phone ?? ''} ${contact.additional ?? ''}`.replace(/\D/g, '').includes(needle),
    );
    if (matchesProjectContact) return;

    if (userWorkspaceId) {
      const userWorkspace = await this.userWorkspaceRepository.findOne({
        where: { id: userWorkspaceId, workspaceId },
        select: { id: true, whatsappPhoneE164: true },
      });
      if (userWorkspace?.whatsappPhoneE164?.replace(/\D/g, '').endsWith(needle)) return;
    }
    throw new HttpException('Sender is not a contact on this project or the signed-in recruiter', HttpStatus.FORBIDDEN);
  }
}
