import { Injectable, Logger, Optional } from '@nestjs/common';
import { InjectDataSource, InjectRepository } from '@nestjs/typeorm';

import { randomUUID } from 'crypto';
import { appendFileSync } from 'fs';
import { DataSource, Repository } from 'typeorm';

import { FileFolder } from 'twenty-shared/types';

import { FileService } from 'src/engine/core-modules/file/services/file.service';
import { InjectMessageQueue } from 'src/engine/core-modules/message-queue/decorators/message-queue.decorator';
import { MessageQueue } from 'src/engine/core-modules/message-queue/message-queue.constants';
import { MessageQueueService } from 'src/engine/core-modules/message-queue/services/message-queue.service';
import { NOTHING_TO_SEND } from 'src/engine/core-modules/recruiter-agent/constants/agent-originated-message.constants';
import { UserWorkspaceEntity } from 'src/engine/core-modules/user-workspace/user-workspace.entity';
import { WorkspaceEntity } from 'src/engine/core-modules/workspace/workspace.entity';
import { AiBillingService } from 'src/engine/metadata-modules/ai/ai-billing/services/ai-billing.service';
import { AgentChatStreamingService } from 'src/engine/metadata-modules/ai/ai-chat/services/agent-chat-streaming.service';
import { AgentChatService } from 'src/engine/metadata-modules/ai/ai-chat/services/agent-chat.service';
import { WorkspaceDomainsService } from 'src/engine/core-modules/domain/workspace-domains/services/workspace-domains.service';
import { AiModelRegistryService } from 'src/engine/metadata-modules/ai/ai-models/services/ai-model-registry.service';
import { type AiChatFileAttachment } from 'src/engine/metadata-modules/ai/ai-chat/types/ai-chat-file-attachment.type';
import { RECRUITER_UPDATE_TEMPLATE } from 'src/engine/core-modules/arx-chat/services/whatsapp-api/facebook-whatsapp/whatsapp-template.registry';
import type { AskQuestionItem, ProposedToolCall } from 'twenty-shared/ai';

import {
  AgentMessageLogService,
  type AgentMessageRoute,
} from './agent-message-log.service';
import { DELIVER_WHATSAPP_TURN_JOB_NAME } from './jobs/deliver-whatsapp-turn-job-name.constant';
import { type DeliverWhatsappTurnJobData } from './jobs/deliver-whatsapp-turn-job.types';
import { WhatsappAgentMediaService } from './whatsapp-agent-media.service';
import { WhatsappCloudSenderService } from './whatsapp-cloud-sender.service';
import {
  type ProjectSummary,
  type WhatsappRoute,
  WhatsappAgentRouterService,
} from './whatsapp-agent-router.service';
import {
  buildAnswer,
  buildProposalDecision,
  buildProjectReply,
  errorMessage,
  extractImageFilesFromToolOutput,
  extractMedia,
  extractText,
  formatForWhatsapp,
  isNonEmpty,
  renderPendingProposalPrompt,
  renderPendingQuestionPrompt,
  stripRecordReferences,
  type WhatsappInboundMedia,
  type WhatsappInboundMessage,
  type WhatsappReplyFile,
} from './utils/whatsapp-agent-reply.util';
import { WhatsappLeadIntakeService } from './whatsapp-lead-intake.service';
import { WhatsappLaneIdentityService } from './whatsapp-lane-identity.service';
import { type WhatsappAgentAutomationEvent } from './whatsapp-agent-automation.types';
import { isChatSimulationEnabled } from 'src/engine/core-modules/arx-chat/utils/chat-simulation.util';
import { getChatSimulationPhone } from './whatsapp-simulation-context';
import {
  parseWhatsappCommand,
  type WhatsappCommand,
} from './utils/whatsapp-command.util';

// How long the webhook handler holds a turn open before handing it to the
// delivery job. Meta expects a fast 200 and the handler runs off the request
// path, but a turn that runs long should not keep this process busy.
const REPLY_TIMEOUT_MS = 240_000;
// How long a job-path caller (the delivery job, a resumed turn, an agent turn)
// waits. These already run off the request path, so they can hold much longer
// than the webhook handler. Bounded because each waiter occupies one of the
// ai-stream queue's 20 worker slots for the whole time.
const JOB_WAIT_TIMEOUT_MS = 540_000;
// The delivery job outlives one sourcing subagent (30 minutes) and the main
// agent's turn around it, so a long run's answer still reaches the recruiter
const DELIVERY_WAIT_TIMEOUT_MS = 75 * 60_000;
// One delivery job waits this long, then queues the next one. Shorter than the
// worker's 5-minute shutdown drain, so a waiting job never blocks a restart
const DELIVERY_SLICE_MS = 4 * 60_000;
// A killed worker's stream still looks alive for up to 30 seconds
const DEAD_STREAM_CHECK_MS = 45_000;
// A turn that left no message and has had no stream for this long has died
const QUESTION_DELIVERY_GRACE_MS = 30_000;
const DEAD_TURN_MS = 60_000;
const CUSTOMER_SERVICE_WINDOW_MS = 24 * 60 * 60 * 1000;
const POLL_INTERVAL_MS = 2_000;
const DEBUG_LOG_PATH = '/tmp/wa-agent.log';

export { formatForWhatsapp } from './utils/whatsapp-agent-reply.util';

export type WhatsappChangeValue = {
  metadata?: { phone_number_id?: string; display_phone_number?: string };
  messages?: WhatsappInboundMessage[];
  contacts?: Array<{ profile?: { name?: string }; wa_id?: string }>;
};

export type WhatsappStatusChangeValue = {
  metadata?: { phone_number_id?: string };
  statuses?: Array<{ id?: string; status?: string; recipient_id?: string }>;
};

type StoredToolOutput = { result?: { question?: AskQuestionItem } } | null;

// What the poller found: a finished reply, a question the turn parked on, a
// deliberate pause, or a timeout
type ReplyOutcome =
  | {
      kind: 'reply';
      text: string;
      files: WhatsappReplyFile[];
      messageId: string;
    }
  // text is the rendered question, ready to send as plain text
  | {
      kind: 'question';
      text: string;
      files: WhatsappReplyFile[];
      messageId: string;
    }
  // text is the rendered proposal, ready to send as plain text
  | {
      kind: 'proposal';
      text: string;
      files: WhatsappReplyFile[];
      messageId: string;
    }
  // text is whatever the model wrote alongside the wait call, if anything
  | {
      kind: 'waiting';
      resumeAt: Date;
      text: string | null;
      files: WhatsappReplyFile[];
    }
  // isDead: the turn stopped without an answer, so waiting longer is pointless
  | { kind: 'timeout'; isDead: boolean; turnStreamId: string | null };

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

@Injectable()
export class WhatsappAgentService {
  private readonly logger = new Logger(WhatsappAgentService.name);

  // The agent number is the same Meta Cloud API number the Facebook WhatsApp
  // integration uses, so it reads those vars rather than keeping a duplicate
  // credential set.
  private readonly agentPhoneNumberId =
    process.env.FACEBOOK_WHATSAPP_PHONE_NUMBER_ID?.trim() ?? '';
  // Stored as phoneFrom/phoneTo on the log rows.
  private readonly agentDisplayPhone =
    this.agentPhoneNumberId || 'whatsapp-agent';

  constructor(
    private readonly agentChatStreamingService: AgentChatStreamingService,
    private readonly agentChatService: AgentChatService,
    private readonly aiModelRegistryService: AiModelRegistryService,
    private readonly aiBillingService: AiBillingService,
    private readonly workspaceDomainsService: WorkspaceDomainsService,
    private readonly whatsappCloudSenderService: WhatsappCloudSenderService,
    private readonly whatsappAgentMediaService: WhatsappAgentMediaService,
    private readonly agentMessageLogService: AgentMessageLogService,
    private readonly whatsappAgentRouterService: WhatsappAgentRouterService,
    @InjectMessageQueue(MessageQueue.aiStreamQueue)
    private readonly messageQueueService: MessageQueueService,
    @InjectRepository(UserWorkspaceEntity)
    private readonly userWorkspaceRepository: Repository<UserWorkspaceEntity>,
    @InjectRepository(WorkspaceEntity)
    private readonly workspaceRepository: Repository<WorkspaceEntity>,
    @InjectDataSource()
    private readonly dataSource: DataSource,
    private readonly fileService: FileService,
    @Optional()
    private readonly whatsappLeadIntakeService?: WhatsappLeadIntakeService,
    @Optional()
    private readonly whatsappLaneIdentityService?: WhatsappLaneIdentityService,
  ) {}

  isAgentNumber(phoneNumberId?: string): boolean {
    return (
      isNonEmpty(phoneNumberId) && phoneNumberId === this.agentPhoneNumberId
    );
  }

  async handleInbound(value: WhatsappChangeValue): Promise<void> {
    const message = value.messages?.[0];

    if (!isNonEmpty(message?.from)) {
      return;
    }

    const fromPhone = message.from;
    const phoneE164 = `+${fromPhone.replace(/\D/g, '')}`;

    try {
      await this.handleRecruiterMessage({
        message,
        phoneE164,
        fromPhone,
        profileName: value.contacts?.[0]?.profile?.name ?? null,
      });
    } catch (error) {
      this.debug('handler-error', { error: errorMessage(error) });
      this.logger.error(
        `WhatsApp agent inbound failed: ${errorMessage(error)}`,
      );
      await this.whatsappCloudSenderService.sendText(
        fromPhone,
        'Sorry — something went wrong on my side. Try again in a moment.',
      );
    }
  }

  // A3: delivery statuses for messages the agent number sent. Returns true
  // when the status belonged to an agent message.
  async handleStatuses(value: WhatsappStatusChangeValue): Promise<void> {
    for (const status of value.statuses ?? []) {
      if (!isNonEmpty(status.id) || !isNonEmpty(status.status)) {
        continue;
      }

      const recipientE164 = isNonEmpty(status.recipient_id)
        ? `+${status.recipient_id.replace(/\D/g, '')}`
        : null;

      if (!recipientE164) {
        continue;
      }

      const userWorkspaces = await this.userWorkspaceRepository.find({
        where: { whatsappPhoneE164: recipientE164 },
      });

      await this.agentMessageLogService.updateDeliveryStatus({
        workspaceIds: [
          ...new Set(userWorkspaces.map((item) => item.workspaceId)),
        ],
        externalMessageId: status.id,
        status: status.status,
      });
    }
  }

  private async handleRecruiterMessage({
    message,
    phoneE164,
    fromPhone,
    profileName,
  }: {
    message: WhatsappInboundMessage;
    phoneE164: string;
    fromPhone: string;
    profileName: string | null;
  }): Promise<void> {
    const identity = this.whatsappLaneIdentityService
      ? await this.whatsappLaneIdentityService.resolveRecruiter({
          phoneE164,
          allowSimulation: isChatSimulationEnabled(),
        })
      : null;
    const userWorkspace =
      identity?.userWorkspace ??
      (await this.userWorkspaceRepository.findOne({
        where: { whatsappPhoneE164: phoneE164 },
      }));

    if (!userWorkspace) {
      this.debug('unknown-phone', { phoneE164 });
      if (this.whatsappLeadIntakeService) {
        await this.whatsappLeadIntakeService.handleUnknownNumber({
          message,
          phoneE164,
          fromPhone,
          profileName,
        });
      } else {
        await this.whatsappCloudSenderService.sendText(
          fromPhone,
          'Hi! Are you looking to hire, or are you looking for a new role?',
        );
      }

      return;
    }

    // Second check behind the webhook router: this agent can read every record,
    // so a client login must never get a turn here, even if routing failed
    if (await this.whatsappLaneIdentityService?.isClientLogin(userWorkspace)) {
      this.logger.error(
        `Client login ${userWorkspace.id} reached the recruiter agent; refusing the turn`,
      );
      await this.whatsappCloudSenderService.sendText(
        fromPhone,
        'Sorry — something went wrong on my side. Try again in a moment.',
      );

      return;
    }

    if (
      userWorkspace.whatsappStatus === 'PAUSED' ||
      userWorkspace.whatsappStatus === 'BLOCKED'
    ) {
      return;
    }

    const workspace = await this.workspaceRepository.findOne({
      where: { id: userWorkspace.workspaceId },
    });

    if (!workspace) {
      this.debug('workspace-missing', {
        workspaceId: userWorkspace.workspaceId,
      });

      return;
    }

    const wamid = isNonEmpty(message.id) ? message.id : null;

    // A2: Meta retries webhooks, and the check has to survive restarts
    if (
      wamid &&
      (await this.agentMessageLogService.existsByExternalMessageId(
        workspace.id,
        wamid,
      ))
    ) {
      this.debug('duplicate-wamid', { wamid });

      return;
    }

    const recruiterId =
      await this.agentMessageLogService.findRecruiterWorkspaceMemberId(
        workspace.id,
        userWorkspace.userId,
      );
    const replyToMessageId = isNonEmpty(message.context?.id)
      ? message.context.id
      : null;
    const text = extractText(message);
    const media = extractMedia(message);

    if (!isNonEmpty(text) && !media) {
      await this.agentMessageLogService.log({
        workspaceId: workspace.id,
        direction: 'in',
        recruiterId,
        projectId: null,
        phoneFrom: phoneE164,
        phoneTo: this.agentDisplayPhone,
        text: `[${message.type ?? 'unsupported'} message]`,
        externalMessageId: wamid,
        messageObj: { threadId: null, replyToMessageId, routedBy: 'desk' },
      });
      await this.sendAndLog({
        to: fromPhone,
        body: "I can't read that kind of message yet — send it as text, a PDF, an image or a voice note.",
        workspaceId: workspace.id,
        recruiterId,
        project: null,
        threadId: null,
        replyToMessageId: wamid,
        routedBy: 'desk',
      });

      return;
    }

    const attachment = media
      ? await this.ingestInboundMedia({
          media,
          workspaceId: workspace.id,
          userWorkspaceId: userWorkspace.id,
        })
      : null;

    if (media && attachment === null) {
      await this.agentMessageLogService.log({
        workspaceId: workspace.id,
        direction: 'in',
        recruiterId,
        projectId: null,
        phoneFrom: phoneE164,
        phoneTo: this.agentDisplayPhone,
        text: `[${media.kind}: ${media.filename}]`,
        externalMessageId: wamid,
        messageObj: { threadId: null, replyToMessageId, routedBy: 'desk' },
      });
      await this.sendAndLog({
        to: fromPhone,
        body: "I couldn't open that file — try sending it again.",
        workspaceId: workspace.id,
        recruiterId,
        project: null,
        threadId: null,
        replyToMessageId: wamid,
        routedBy: 'desk',
      });

      return;
    }

    // A voice note arrives as its transcript, so the turn reads as if the
    // recruiter had typed it. A file keeps its caption and gains the fileId the
    // model needs to reference it in a tool call.
    const turnText = isNonEmpty(attachment?.text)
      ? attachment.text
      : isNonEmpty(text)
        ? text
        : `Attached file: ${media?.filename ?? 'file'}`;
    const fileAttachments = attachment?.fileAttachments ?? [];

    // Commands are answered before any model call, so they cost nothing and
    // work even when the thread is parked on a question
    const command = parseWhatsappCommand(turnText);

    const route = command
      ? await this.whatsappAgentRouterService.resolveCommandThread({
          workspaceId: workspace.id,
          userWorkspace,
          recruiterId,
        })
      : await this.whatsappAgentRouterService.route({
          workspaceId: workspace.id,
          userWorkspace,
          recruiterId,
          text: turnText,
          replyToMessageId,
          ...(message.context?.projectId
            ? { projectId: message.context.projectId }
            : {}),
        });

    this.debug('inbound', {
      phoneE164,
      workspaceId: workspace.id,
      threadId: route.threadId,
      projectId: route.project?.id ?? null,
      routedBy: route.routedBy,
      text: turnText.slice(0, 120),
    });

    await this.agentMessageLogService.log({
      workspaceId: workspace.id,
      direction: 'in',
      recruiterId,
      projectId: route.project?.id ?? null,
      phoneFrom: phoneE164,
      phoneTo: this.agentDisplayPhone,
      text: turnText,
      externalMessageId: wamid,
      messageObj: {
        threadId: route.threadId,
        replyToMessageId,
        routedBy: route.routedBy,
      },
    });

    if (!identity?.simulated) {
      await this.userWorkspaceRepository.update(userWorkspace.id, {
        whatsappLastInboundAt: new Date(),
      });
    }

    if (command) {
      await this.handleCommand({
        command,
        route,
        workspaceId: workspace.id,
        userWorkspace,
        recruiterId,
        fromPhone,
        replyToMessageId: wamid,
      });

      return;
    }

    const threadId = route.threadId;
    const startedAt = new Date();
    const modelId = this.aiModelRegistryService.resolveAvailableModelId(
      workspace.smartModel,
      workspace,
    );

    await this.aiBillingService.assertHasAvailableCreditsOrThrow(
      workspace.id,
      modelId,
    );

    const deliveryTarget: DeliveryTarget = {
      to: fromPhone,
      workspace,
      recruiterId,
      project: route.project,
      threadId,
      replyToMessageId: wamid,
      routedBy: route.routedBy,
    };

    // A pending question must be answered, not queued behind — otherwise the thread stalls forever.
    const pendingQuestion = await this.getPendingQuestion(threadId);

    if (pendingQuestion) {
      const answer = buildAnswer(turnText, pendingQuestion.questions);

      if (answer === null) {
        await this.deliverReply({
          ...deliveryTarget,
          text: renderPendingQuestionPrompt(pendingQuestion.questions),
          isPlainText: true,
        });

        return;
      }

      this.debug('answering-question', {
        threadId,
        answer: JSON.stringify(answer),
      });

      const resumed =
        await this.agentChatStreamingService.answerToolCallAndResumeStream({
          threadId,
          toolCallId: pendingQuestion.toolCallId,
          response: answer,
          userWorkspaceId: userWorkspace.id,
          workspace,
          modelId,
        });

      const answeredReply = await this.waitForReply({
        threadId,
        since: startedAt,
        turnStreamId: resumed.streamId,
        turnId: resumed.turnId,
      });

      if (answeredReply.kind === 'reply') {
        await this.deliverReply({
          ...deliveryTarget,
          text: answeredReply.text,
          files: answeredReply.files,
        });
      }

      if (
        answeredReply.kind === 'question' ||
        answeredReply.kind === 'proposal'
      ) {
        await this.deliverReply({
          ...deliveryTarget,
          text: answeredReply.text,
          files: answeredReply.files,
          isPlainText: true,
        });

        await this.runQueuedBehindQuestion({
          threadId,
          workspaceId: workspace.id,
          userWorkspaceId: userWorkspace.id,
        });
      }

      if (answeredReply.kind === 'timeout') {
        await this.handOffToDeliveryJob({
          deliveryTarget,
          userWorkspaceId: userWorkspace.id,
          since: startedAt,
          turnStreamId: answeredReply.turnStreamId,
        });
      }

      return;
    }

    // A proposed call parks the thread the same way a question does. WhatsApp
    // has no approval card, so the reply is read as approve/reject here; a
    // message that is neither skips the proposal and runs as a new turn.
    const pendingProposal = await this.getPendingProposal(threadId);

    if (pendingProposal) {
      const decision = buildProposalDecision(turnText);

      if (decision === null) {
        await this.deliverReply({
          ...deliveryTarget,
          text: renderPendingProposalPrompt(pendingProposal.proposal),
          isPlainText: true,
        });

        return;
      }

      this.debug('answering-proposal', {
        threadId,
        decision: JSON.stringify(decision),
      });

      const resumed =
        await this.agentChatStreamingService.answerToolCallAndResumeStream({
          threadId,
          toolCallId: pendingProposal.toolCallId,
          response: decision,
          userWorkspaceId: userWorkspace.id,
          workspace,
          modelId,
        });

      const proposalReply = await this.waitForReply({
        threadId,
        since: startedAt,
        turnStreamId: resumed.streamId,
        turnId: resumed.turnId,
      });

      if (proposalReply.kind === 'reply') {
        await this.deliverReply({
          ...deliveryTarget,
          text: proposalReply.text,
          files: proposalReply.files,
        });

        return;
      }

      if (
        proposalReply.kind === 'question' ||
        proposalReply.kind === 'proposal'
      ) {
        await this.deliverReply({
          ...deliveryTarget,
          text: proposalReply.text,
          files: proposalReply.files,
          isPlainText: true,
        });

        await this.runQueuedBehindQuestion({
          threadId,
          workspaceId: workspace.id,
          userWorkspaceId: userWorkspace.id,
        });

        return;
      }

      if (proposalReply.kind === 'timeout') {
        await this.handOffToDeliveryJob({
          deliveryTarget,
          userWorkspaceId: userWorkspace.id,
          since: startedAt,
          turnStreamId: proposalReply.turnStreamId,
        });
      }

      return;
    }

    // A form cannot be filled in a chat. Close it as skipped so the message
    // that arrived instead is not queued behind it forever.
    const pendingFormToolCallId = await this.getPendingFormToolCallId(threadId);

    if (pendingFormToolCallId) {
      this.debug('skipping-form', { threadId });

      await this.agentChatService.skipPendingToolCall({
        threadId,
        toolCallId: pendingFormToolCallId,
        workspaceId: workspace.id,
      });
    }

    const streamResult = await this.agentChatStreamingService.streamAgentChat({
      threadId,
      userWorkspaceId: userWorkspace.id,
      workspace,
      text: turnText,
      // Marks the transport. It is persisted on the thread and replayed on
      // resumed turns, which is what keeps replies short after an ask_question.
      browsingContext: {
        type: 'whatsapp',
        simulation: isChatSimulationEnabled(),
        phone: getChatSimulationPhone(),
      },
      messageId: randomUUID(),
      fileAttachments,
    });

    this.debug('queued', {
      threadId,
      queued: streamResult.queued,
      streamId: 'streamId' in streamResult ? streamResult.streamId : null,
    });

    if (streamResult.queued) {
      // The answer is delivered by the job that starts the queued message
      await this.deliverReply({
        ...deliveryTarget,
        text: 'Got it. I am still on your earlier message and will do this next.',
        isPlainText: true,
      });
      await this.startQueueIfTurnDied({
        threadId,
        workspaceId: workspace.id,
        userWorkspaceId: userWorkspace.id,
      });

      return;
    }

    const reply = await this.waitForReply({
      threadId,
      since: startedAt,
      turnStreamId: streamResult.streamId,
      recoverFor: {
        workspaceId: workspace.id,
        userWorkspaceId: userWorkspace.id,
      },
    });

    if (await this.wasDelivered(reply)) {
      return;
    }

    if (reply.kind === 'question' || reply.kind === 'proposal') {
      await this.deliverReply({
        ...deliveryTarget,
        text: reply.text,
        files: reply.files,
        isPlainText: true,
      });

      await this.runQueuedBehindQuestion({
        threadId,
        workspaceId: workspace.id,
        userWorkspaceId: userWorkspace.id,
      });

      return;
    }

    if (reply.kind === 'waiting') {
      // The agent is deliberately paused. Send whatever it wrote alongside the
      // wait call; the resume job sends the real reply when the wait ends.
      if (isNonEmpty(reply.text) || reply.files.length > 0) {
        await this.deliverReply({
          ...deliveryTarget,
          text: reply.text ?? '',
          files: reply.files,
        });
      }

      return;
    }

    if (reply.kind === 'timeout') {
      // The turn is still running. Hand it to the delivery job instead of
      // dropping it: the recruiter gets an acknowledgement now and the real
      // reply when the turn lands.
      await this.handOffToDeliveryJob({
        deliveryTarget,
        userWorkspaceId: userWorkspace.id,
        since: startedAt,
        turnStreamId: reply.turnStreamId,
      });

      return;
    }

    await this.deliverReply({
      ...deliveryTarget,
      text: reply.text,
      files: reply.files,
    });
  }

  private async handleCommand({
    command,
    route,
    workspaceId,
    userWorkspace,
    recruiterId,
    fromPhone,
    replyToMessageId,
  }: {
    command: WhatsappCommand;
    route: WhatsappRoute;
    workspaceId: string;
    userWorkspace: UserWorkspaceEntity;
    recruiterId: string | null;
    fromPhone: string;
    replyToMessageId: string | null;
  }): Promise<void> {
    const freshThread = await this.agentChatService.resetThread({
      threadId: route.threadId,
      userWorkspaceId: userWorkspace.id,
      workspaceId,
      projectId: route.project?.id ?? null,
      title: route.project?.label ?? null,
    });

    if (!route.project) {
      await this.whatsappAgentRouterService.repointDeskThread({
        userWorkspace,
        threadId: freshThread.id,
      });
    }

    this.debug('command', {
      command: command.name,
      threadId: freshThread.id,
      projectId: route.project?.id ?? null,
    });

    await this.sendAndLog({
      to: fromPhone,
      body: route.project
        ? `Context cleared for ${route.project.label}. Ask me anything to start fresh.`
        : 'Context cleared. Ask me anything to start fresh.',
      workspaceId,
      recruiterId,
      project: route.project,
      threadId: freshThread.id,
      replyToMessageId,
      routedBy: route.routedBy,
    });
  }

  // The handler cannot hold the chat open any longer, so the turn is handed to
  // a job that keeps waiting. The recruiter gets one short acknowledgement now
  // rather than a failure, and the reply arrives when the turn finishes.
  private async handOffToDeliveryJob({
    deliveryTarget,
    userWorkspaceId,
    since,
    turnStreamId = null,
  }: {
    deliveryTarget: DeliveryTarget;
    userWorkspaceId: string;
    since: Date;
    turnStreamId?: string | null;
  }): Promise<void> {
    const { threadId, workspace, recruiterId, project, to } = deliveryTarget;

    if (!threadId) {
      return;
    }

    await this.deliverReply({
      ...deliveryTarget,
      text: 'Still working on this — I will send the answer here as soon as it is ready.',
      isPlainText: true,
    });

    await this.enqueueDelivery({
      workspaceId: workspace.id,
      userWorkspaceId,
      threadId,
      since,
      deadline: new Date(Date.now() + DELIVERY_WAIT_TIMEOUT_MS),
      replyToMessageId: null,
      routedBy: deliveryTarget.routedBy,
      turnStreamId,
    });

    this.debug('handed-off', {
      threadId,
      to,
      recruiterId,
      projectId: project?.id ?? null,
    });
  }

  private async enqueueDelivery({
    since,
    deadline,
    ...data
  }: Omit<
    DeliverWhatsappTurnJobData,
    'since' | 'deadline' | 'simulation' | 'phone'
  > & {
    since: Date;
    deadline: Date;
  }): Promise<void> {
    await this.messageQueueService
      .add<DeliverWhatsappTurnJobData>(
        DELIVER_WHATSAPP_TURN_JOB_NAME,
        {
          ...data,
          since: since.toISOString(),
          deadline: deadline.toISOString(),
          simulation: isChatSimulationEnabled(),
          phone: getChatSimulationPhone(),
        },
        {
          id: `deliver-whatsapp-turn-${data.threadId}-${since.getTime()}-${Date.now()}`,
        },
      )
      .catch((error: unknown) => {
        this.logger.error(
          `Could not hand off WhatsApp turn for thread ${data.threadId}: ${errorMessage(error)}`,
        );
      });
  }

  // A message can queue behind a turn whose worker was just killed. Nothing
  // else would start it, so watch until that stream is known alive or dead.
  private async startQueueIfTurnDied({
    threadId,
    workspaceId,
    userWorkspaceId,
  }: {
    threadId: string;
    workspaceId: string;
    userWorkspaceId: string;
  }): Promise<void> {
    const deadline = Date.now() + DEAD_STREAM_CHECK_MS;

    while (Date.now() < deadline) {
      const rows: Array<{ activeStreamId: string | null }> =
        await this.dataSource.query(
          `SELECT "activeStreamId" FROM core."agentChatThread" WHERE id = $1`,
          [threadId],
        );
      const activeStreamId = rows[0]?.activeStreamId ?? null;

      if (!isNonEmpty(activeStreamId)) {
        return;
      }

      const interrupted = await this.agentChatStreamingService.reapDeadStream({
        thread: { id: threadId, activeStreamId },
        workspaceId,
      });

      if (interrupted !== null) {
        await this.agentChatStreamingService.recoverInterruptedTurn({
          threadId,
          userWorkspaceId,
          workspaceId,
          hasTitle: true,
          deadStreamId: activeStreamId,
        });

        return;
      }

      await sleep(POLL_INTERVAL_MS);
    }
  }

  // Called by the delivery job once the handler has let go. It keeps waiting
  // for the turn and sends whatever it produced, so a long turn still reaches
  // the recruiter instead of being dropped.
  async deliverTurn({
    workspaceId,
    userWorkspaceId,
    threadId,
    since,
    deadline,
    replyToMessageId,
    routedBy,
    turnStreamId = null,
  }: {
    workspaceId: string;
    userWorkspaceId: string;
    threadId: string;
    since: Date;
    deadline: Date;
    replyToMessageId: string | null;
    routedBy: AgentMessageRoute;
    turnStreamId?: string | null;
  }): Promise<{ delivered: boolean }> {
    const [userWorkspace, workspace] = await Promise.all([
      this.userWorkspaceRepository.findOne({ where: { id: userWorkspaceId } }),
      this.workspaceRepository.findOne({ where: { id: workspaceId } }),
    ]);

    if (!userWorkspace || !workspace) {
      return { delivered: false };
    }

    const recipient = this.getReachablePhone(userWorkspace);
    const boundPhone = recipient ?? this.getBoundPhone(userWorkspace);

    if (!boundPhone) {
      return { delivered: false };
    }

    const remainingMs = deadline.getTime() - Date.now();

    if (remainingMs <= 0) {
      return { delivered: false };
    }

    const reply = await this.waitForReply({
      threadId,
      since,
      timeoutMs: Math.min(remainingMs, DELIVERY_SLICE_MS),
      stopWhenDead: true,
      recoverFor: { workspaceId, userWorkspaceId },
      turnStreamId,
    });

    if (
      reply.kind === 'timeout' &&
      !reply.isDead &&
      deadline.getTime() > Date.now()
    ) {
      await this.enqueueDelivery({
        workspaceId,
        userWorkspaceId,
        threadId,
        since,
        deadline,
        replyToMessageId,
        routedBy,
        turnStreamId: reply.turnStreamId,
      });

      return { delivered: false };
    }

    if (reply.kind === 'timeout') {
      // The turn outlived even the delivery window. Say so once, so the
      // recruiter is not left waiting on a message that will never come.
      await this.deliverProactive({
        userWorkspace,
        to: boundPhone,
        workspace,
        recruiterId:
          await this.agentMessageLogService.findRecruiterWorkspaceMemberId(
            workspaceId,
            userWorkspace.userId,
          ),
        project: await this.whatsappAgentRouterService.findThreadProject(
          workspaceId,
          threadId,
        ),
        threadId,
        replyToMessageId,
        routedBy,
        text: 'That one did not finish. Ask me again and I will pick it up from here.',
        isPlainText: true,
      });

      return { delivered: false };
    }

    if (reply.kind === 'waiting') {
      // The turn paused on a wait; the resume job delivers the real reply.
      if (isNonEmpty(reply.text) || reply.files.length > 0) {
        await this.deliverProactive({
          userWorkspace,
          to: boundPhone,
          workspace,
          recruiterId:
            await this.agentMessageLogService.findRecruiterWorkspaceMemberId(
              workspaceId,
              userWorkspace.userId,
            ),
          project: await this.whatsappAgentRouterService.findThreadProject(
            workspaceId,
            threadId,
          ),
          threadId,
          replyToMessageId,
          routedBy,
          text: reply.text ?? '',
          files: reply.files,
        });
      }

      return { delivered: isNonEmpty(reply.text) || reply.files.length > 0 };
    }

    if (await this.wasDelivered(reply)) {
      return { delivered: false };
    }

    await this.deliverProactive({
      userWorkspace,
      to: boundPhone,
      workspace,
      recruiterId:
        await this.agentMessageLogService.findRecruiterWorkspaceMemberId(
          workspaceId,
          userWorkspace.userId,
        ),
      project: await this.whatsappAgentRouterService.findThreadProject(
        workspaceId,
        threadId,
      ),
      threadId,
      replyToMessageId,
      routedBy,
      text: reply.text,
      files: reply.files,
      isPlainText: reply.kind === 'question' || reply.kind === 'proposal',
    });

    if (reply.kind === 'question' || reply.kind === 'proposal') {
      await this.runQueuedBehindQuestion({
        threadId,
        workspaceId,
        userWorkspaceId,
      });
    }

    return { delivered: true };
  }

  // Delivers the reply of a turn that resumed on its own (a wait_for_duration
  // ending). The original webhook handler has already returned, so without this
  // the resumed text would be persisted but never reach WhatsApp.
  async deliverResumedTurn({
    workspaceId,
    userWorkspaceId,
    threadId,
    since,
  }: {
    workspaceId: string;
    userWorkspaceId: string;
    threadId: string;
    since: Date;
  }): Promise<{ delivered: boolean }> {
    const [userWorkspace, workspace] = await Promise.all([
      this.userWorkspaceRepository.findOne({ where: { id: userWorkspaceId } }),
      this.workspaceRepository.findOne({ where: { id: workspaceId } }),
    ]);

    if (!userWorkspace || !workspace) {
      return { delivered: false };
    }

    const recipient = this.getReachablePhone(userWorkspace);
    const boundPhone = recipient ?? this.getBoundPhone(userWorkspace);

    if (!boundPhone) {
      return { delivered: false };
    }

    const reply = await this.waitForReply({
      threadId,
      since,
      timeoutMs: DELIVERY_SLICE_MS,
      stopWhenDead: true,
      recoverFor: { workspaceId, userWorkspaceId },
    });

    // A queued message can start a run far longer than one job may wait
    if (reply.kind === 'timeout' && !reply.isDead) {
      await this.enqueueDelivery({
        workspaceId,
        userWorkspaceId,
        threadId,
        since,
        deadline: new Date(Date.now() + DELIVERY_WAIT_TIMEOUT_MS),
        replyToMessageId: null,
        routedBy: 'agent',
        turnStreamId: reply.turnStreamId,
      });

      return { delivered: false };
    }

    if (reply.kind === 'waiting') {
      // The resumed turn paused again: send its own line if it wrote one, and
      // let the next resume deliver the real reply.
      if (isNonEmpty(reply.text) || reply.files.length > 0) {
        await this.deliverProactive({
          userWorkspace,
          to: boundPhone,
          workspace,
          recruiterId:
            await this.agentMessageLogService.findRecruiterWorkspaceMemberId(
              workspaceId,
              userWorkspace.userId,
            ),
          project: await this.whatsappAgentRouterService.findThreadProject(
            workspaceId,
            threadId,
          ),
          threadId,
          replyToMessageId: null,
          routedBy: 'agent',
          text: reply.text ?? '',
          files: reply.files,
        });
      }

      return { delivered: isNonEmpty(reply.text) || reply.files.length > 0 };
    }

    // A question is a reply too: the agent asking the recruiter to approve a
    // stage is the whole point of a news turn, and dropping it would leave the
    // thread parked with nothing sent.
    if (
      reply.kind !== 'reply' &&
      reply.kind !== 'proposal' &&
      reply.kind !== 'question'
    ) {
      return { delivered: false };
    }

    if (await this.wasDelivered(reply)) {
      return { delivered: false };
    }

    await this.deliverProactive({
      userWorkspace,
      to: boundPhone,
      workspace,
      recruiterId:
        await this.agentMessageLogService.findRecruiterWorkspaceMemberId(
          workspaceId,
          userWorkspace.userId,
        ),
      project: await this.whatsappAgentRouterService.findThreadProject(
        workspaceId,
        threadId,
      ),
      threadId,
      replyToMessageId: null,
      routedBy: 'agent',
      text: reply.text,
      files: reply.files,
      isPlainText: reply.kind !== 'reply',
    });

    if (reply.kind === 'question' || reply.kind === 'proposal') {
      await this.runQueuedBehindQuestion({
        threadId,
        workspaceId,
        userWorkspaceId,
      });
    }

    return { delivered: true };
  }

  // A credential save or Naukri MFA approval happens outside the chat, after
  // the turn that asked for it has already replied. Re-enter the thread with a
  // note so the agent can pick the task back up and tell the recruiter.
  async resumeAfterAutomationEvent(
    event: WhatsappAgentAutomationEvent,
  ): Promise<{ delivered: boolean }> {
    if (!isNonEmpty(event.threadId)) {
      return { delivered: false };
    }

    const rows: Array<{ userWorkspaceId: string }> =
      await this.dataSource.query(
        `SELECT "userWorkspaceId" FROM core."agentChatThread"
         WHERE id = $1 AND "workspaceId" = $2 AND "deletedAt" IS NULL LIMIT 1`,
        [event.threadId, event.workspaceId],
      );
    const userWorkspaceId = rows[0]?.userWorkspaceId;

    if (!userWorkspaceId) {
      this.logger.warn(
        `Skipped automation resume for missing thread ${event.threadId}`,
      );

      return { delivered: false };
    }

    const text =
      event.reason === 'naukri_mfa_approved'
        ? 'Naukri MFA was approved. The recruiter portal login is complete; continue the task you were doing.'
        : `The ${event.service ?? 'requested'} credential was saved to the vault. Continue the task you were doing.`;

    return this.runAgentTurn({
      workspaceId: event.workspaceId,
      userWorkspaceId,
      threadId: event.threadId,
      text,
    });
  }

  // Starts a turn the recruiter did not trigger (a scheduled task, candidate
  // news) and sends the reply to their WhatsApp when it can (C3, D4)
  async runAgentTurn({
    workspaceId,
    userWorkspaceId,
    threadId,
    text,
  }: {
    workspaceId: string;
    userWorkspaceId: string;
    threadId: string;
    text: string;
  }): Promise<{ delivered: boolean }> {
    const [userWorkspace, workspace] = await Promise.all([
      this.userWorkspaceRepository.findOne({ where: { id: userWorkspaceId } }),
      this.workspaceRepository.findOne({ where: { id: workspaceId } }),
    ]);

    if (!userWorkspace || !workspace) {
      return { delivered: false };
    }

    await this.releaseOpenQuestion({ workspaceId, threadId });

    const startedAt = new Date();

    const streamResult = await this.agentChatStreamingService.streamAgentChat({
      threadId,
      userWorkspaceId,
      workspace,
      text,
      browsingContext: {
        type: 'whatsapp',
        simulation: isChatSimulationEnabled(),
        phone: getChatSimulationPhone(),
      },
      messageId: randomUUID(),
    });

    // The thread was busy, so the message is queued and a later stream job runs
    // it. Waiting here would either grab the running turn's reply or time out,
    // and the queued turn would then run with no delivery attached. The drain
    // delivers it instead, because the message carries an agent prefix.
    if (streamResult.queued) {
      return { delivered: false };
    }

    const recipient = this.getReachablePhone(userWorkspace);
    const boundPhone = recipient ?? this.getBoundPhone(userWorkspace);

    if (!boundPhone) {
      // The turn still runs; the recruiter sees it in the app
      return { delivered: false };
    }

    // This already runs in a job, so it can hold the turn open far longer than
    // the webhook handler can
    const reply = await this.waitForReply({
      threadId,
      since: startedAt,
      timeoutMs: JOB_WAIT_TIMEOUT_MS,
    });

    // A question or proposal is the reply: the turn parked on ask_question or
    // a proposed call, and the recruiter has to see the options to answer.
    // Only a wait (resume job owns it) or a timeout leaves nothing to send.
    if (
      reply.kind !== 'reply' &&
      reply.kind !== 'question' &&
      reply.kind !== 'proposal'
    ) {
      return { delivered: false };
    }

    const recruiterId =
      await this.agentMessageLogService.findRecruiterWorkspaceMemberId(
        workspaceId,
        userWorkspace.userId,
      );

    if (await this.wasDelivered(reply)) {
      return { delivered: false };
    }

    await this.deliverProactive({
      userWorkspace,
      to: boundPhone,
      workspace,
      recruiterId,
      project: await this.whatsappAgentRouterService.findThreadProject(
        workspaceId,
        threadId,
      ),
      threadId,
      replyToMessageId: null,
      routedBy: 'agent',
      text: reply.text,
      files: reply.files,
    });

    if (reply.kind === 'question' || reply.kind === 'proposal') {
      await this.runQueuedBehindQuestion({
        threadId,
        workspaceId,
        userWorkspaceId,
      });
    }

    return { delivered: true };
  }

  // A message that arrived while the turn was still running was sent before the
  // recruiter saw the question, so it does not wait for the answer
  private async runQueuedBehindQuestion({
    threadId,
    workspaceId,
    userWorkspaceId,
  }: {
    threadId: string;
    workspaceId: string;
    userWorkspaceId: string;
  }): Promise<void> {
    if (
      !(await this.agentChatService.hasQueuedMessages({
        threadId,
        workspaceId,
      }))
    ) {
      return;
    }

    await this.releaseOpenQuestion({ workspaceId, threadId });
    await this.agentChatStreamingService.flushNextQueuedMessage(
      threadId,
      userWorkspaceId,
      workspaceId,
      true,
    );
  }

  async isThreadBusy(threadId: string): Promise<boolean> {
    const rows: Array<{ activeStreamId: string | null }> =
      await this.dataSource.query(
        `SELECT "activeStreamId" FROM core."agentChatThread" WHERE id = $1`,
        [threadId],
      );

    return isNonEmpty(rows[0]?.activeStreamId);
  }

  // An open question parks the thread, so news would wait until the recruiter
  // happens to answer. The question is let go, not lost: the agent still sees
  // it, and a later "1" or "yes" reaches it as a normal message.
  private async releaseOpenQuestion({
    workspaceId,
    threadId,
  }: {
    workspaceId: string;
    threadId: string;
  }): Promise<void> {
    const question = await this.getPendingQuestion(threadId);

    if (!question) {
      return;
    }

    const rows: Array<{ createdAt: Date }> = await this.dataSource.query(
      `SELECT "createdAt" FROM core."agentMessagePart"
       WHERE "toolCallId" = $1 ORDER BY "createdAt" DESC LIMIT 1`,
      [question.toolCallId],
    );
    const askedAt = rows[0] ? new Date(rows[0].createdAt).getTime() : 0;

    // The turn that asked reads the open question to send it; letting go
    // sooner would drop it before the recruiter saw it
    await sleep(Math.max(0, askedAt + QUESTION_DELIVERY_GRACE_MS - Date.now()));

    await this.agentChatService.skipPendingToolCall({
      threadId,
      toolCallId: question.toolCallId,
      workspaceId,
      message:
        'Not answered yet: an update came in first. The recruiter has already seen this question and may still answer it in a later message, even with just a number or "yes". Do not take the silence as a yes. Ask again only if the update changes the question.',
    });
  }

  // A6: tells the recruiter which project the desk conversation moved to. The
  // logged message sets the focus (A4.3) and can be swipe-replied to.
  async sendProjectFocus({
    workspaceId,
    userWorkspaceId,
    projectId,
  }: {
    workspaceId: string;
    userWorkspaceId: string;
    projectId: string;
  }): Promise<{
    sent: boolean;
    project: ProjectSummary | null;
    threadId: string | null;
    reason?: string;
  }> {
    const [userWorkspace, workspace] = await Promise.all([
      this.userWorkspaceRepository.findOne({ where: { id: userWorkspaceId } }),
      this.workspaceRepository.findOne({ where: { id: workspaceId } }),
    ]);

    if (!userWorkspace || !workspace) {
      return {
        sent: false,
        project: null,
        threadId: null,
        reason: 'Recruiter not found',
      };
    }

    const route = await this.whatsappAgentRouterService.routeToProject({
      workspaceId,
      userWorkspace,
      projectId,
      routedBy: 'agent',
    });

    if (!route.project) {
      return {
        sent: false,
        project: null,
        threadId: null,
        reason: 'Project not found',
      };
    }

    const recipient = this.getReachablePhone(userWorkspace);
    const boundPhone = recipient ?? this.getBoundPhone(userWorkspace);

    if (!boundPhone) {
      return {
        sent: false,
        project: route.project,
        threadId: route.threadId,
        reason:
          'The recruiter has no WhatsApp connected, or their 24-hour WhatsApp window is closed',
      };
    }

    const recruiterId =
      await this.agentMessageLogService.findRecruiterWorkspaceMemberId(
        workspaceId,
        userWorkspace.userId,
      );

    const sent = await this.deliverProactive({
      userWorkspace,
      to: boundPhone,
      workspace,
      recruiterId,
      project: route.project,
      threadId: route.threadId,
      replyToMessageId: null,
      routedBy: 'agent',
      text: `Now on: ${route.project.label}`,
      isPlainText: true,
      useProjectReply: false,
    });

    return {
      sent,
      project: route.project,
      threadId: route.threadId,
      ...(sent
        ? {}
        : {
            reason:
              'The recruiter has no WhatsApp connected, or their 24-hour WhatsApp window is closed',
          }),
    };
  }

  // A standalone line to the recruiter on the project thread (or the desk
  // thread when no project is given). Used to pre-inform about a scheduled
  // wake-up and to report back from one.
  async notifyRecruiter({
    workspaceId,
    userWorkspaceId,
    projectId,
    text,
  }: {
    workspaceId: string;
    userWorkspaceId: string;
    projectId?: string | null;
    text: string;
  }): Promise<{ sent: boolean; threadId: string | null; reason?: string }> {
    const [userWorkspace, workspace] = await Promise.all([
      this.userWorkspaceRepository.findOne({ where: { id: userWorkspaceId } }),
      this.workspaceRepository.findOne({ where: { id: workspaceId } }),
    ]);

    if (!userWorkspace || !workspace) {
      return { sent: false, threadId: null, reason: 'Recruiter not found' };
    }

    const route = await this.whatsappAgentRouterService.routeToProject({
      workspaceId,
      userWorkspace,
      projectId: projectId ?? null,
      routedBy: 'agent',
    });

    const recipient = this.getReachablePhone(userWorkspace);
    const boundPhone = recipient ?? this.getBoundPhone(userWorkspace);

    if (!boundPhone) {
      return {
        sent: false,
        threadId: route.threadId,
        reason:
          'The recruiter has no WhatsApp connected, or their 24-hour WhatsApp window is closed',
      };
    }

    const sent = await this.deliverProactive({
      userWorkspace,
      to: boundPhone,
      workspace,
      recruiterId:
        await this.agentMessageLogService.findRecruiterWorkspaceMemberId(
          workspaceId,
          userWorkspace.userId,
        ),
      project: route.project,
      threadId: route.threadId,
      replyToMessageId: null,
      routedBy: 'agent',
      text,
      isPlainText: true,
      useProjectReply: false,
    });

    return {
      sent,
      threadId: route.threadId,
      ...(sent
        ? {}
        : {
            reason:
              'The recruiter has no WhatsApp connected, or their 24-hour WhatsApp window is closed',
          }),
    };
  }

  // A media message carries only a Meta id, so the bytes are fetched and
  // stored as an AgentChat file before the turn runs. That is the same file
  // shape Ask AI uploads, so the model sees it natively (PDF, image) or through
  // the code interpreter, and a tool can act on it by fileId.
  private async ingestInboundMedia({
    media,
    workspaceId,
    userWorkspaceId,
  }: {
    media: WhatsappInboundMedia;
    workspaceId: string;
    userWorkspaceId: string;
  }): Promise<{
    text: string | null;
    fileAttachments: AiChatFileAttachment[];
  } | null> {
    const downloaded = await this.whatsappAgentMediaService.downloadMedia(
      media.mediaId,
    );

    if (!downloaded) {
      return null;
    }

    const stored = await this.whatsappAgentMediaService.storeAsAgentChatFile({
      buffer: downloaded.buffer,
      filename: media.filename,
      workspaceId,
    });

    if (!stored) {
      return null;
    }

    if (media.kind === 'audio') {
      const transcript = await this.whatsappAgentMediaService.transcribeAudio({
        buffer: downloaded.buffer,
        filename: media.filename,
        workspaceId,
        userWorkspaceId,
      });

      // A voice note is the message, so its transcript replaces the text. The
      // file is still attached so the agent can replay it if it needs to.
      return {
        text: isNonEmpty(transcript)
          ? transcript
          : (media.caption ?? 'Voice note (could not be transcribed)'),
        fileAttachments: [stored],
      };
    }

    const caption = media.caption ?? `Attached file: ${media.filename}`;

    return {
      text: `${caption}\n\n[Attached file: ${stored.filename} fileId=${stored.id}]`,
      fileAttachments: [stored],
    };
  }

  // The bound number regardless of the 24h window, so a proactive update can
  // fall back to an approved template instead of being dropped.
  private getBoundPhone(userWorkspace: UserWorkspaceEntity): string | null {
    if (
      isNonEmpty(userWorkspace.whatsappPhoneE164) &&
      userWorkspace.whatsappStatus !== 'PAUSED' &&
      userWorkspace.whatsappStatus !== 'BLOCKED'
    ) {
      return userWorkspace.whatsappPhoneE164.replace(/\D/g, '');
    }

    // Simulator mode: a lane whose userWorkspace has no bound number still
    // replies to the lab phone that started the turn.
    return getChatSimulationPhone();
  }

  // Sends a proactive message: free-form inside the 24h window, otherwise the
  // approved recruiter utility template so the update still reaches the phone.
  private async deliverProactive({
    userWorkspace,
    to,
    workspace,
    recruiterId,
    project,
    threadId,
    replyToMessageId,
    routedBy,
    text,
    files = [],
    isPlainText = false,
    useProjectReply = true,
  }: DeliveryTarget & {
    userWorkspace: UserWorkspaceEntity;
    text: string;
    files?: WhatsappReplyFile[];
    isPlainText?: boolean;
    useProjectReply?: boolean;
  }): Promise<boolean> {
    // The agent woke up on its own and decided there is nothing to say
    if (text.trim() === NOTHING_TO_SEND && files.length === 0) {
      return false;
    }

    if (this.getReachablePhone(userWorkspace)) {
      if (useProjectReply) {
        await this.deliverReply({
          to,
          workspace,
          recruiterId,
          project,
          threadId,
          replyToMessageId,
          routedBy,
          text,
          files,
          isPlainText,
        });
      } else {
        await this.sendAndLog({
          to,
          body: text,
          workspaceId: workspace.id,
          recruiterId,
          project,
          threadId,
          replyToMessageId,
          routedBy,
        });
      }

      return true;
    }

    const firstName =
      (await this.agentMessageLogService.findRecruiterFirstName(
        workspace.id,
        userWorkspace.userId,
      )) ?? 'there';
    const updateText = this.sanitizeTemplateParam(text);
    const sent = await this.whatsappCloudSenderService.sendTemplate({
      to,
      templateName: RECRUITER_UPDATE_TEMPLATE,
      parameters: [firstName, updateText],
    });

    if (!sent) {
      return false;
    }

    await this.agentMessageLogService.log({
      workspaceId: workspace.id,
      direction: 'out',
      recruiterId,
      projectId: project?.id ?? null,
      phoneFrom: this.agentDisplayPhone,
      phoneTo: `+${to.replace(/\D/g, '')}`,
      text: `[Template: ${RECRUITER_UPDATE_TEMPLATE}] ${updateText}`,
      externalMessageId: sent.messageId,
      messageObj: { threadId, replyToMessageId, routedBy },
    });

    return true;
  }

  // Meta rejects newlines and empty values inside template parameters
  private sanitizeTemplateParam(value: string): string {
    const normalized = value.replace(/\s+/g, ' ').trim();

    return normalized.length > 0 ? normalized.slice(0, 900) : '-';
  }

  // Free-form messages need the recruiter to have written in the last 24
  // hours; past that WhatsApp requires an approved template
  private getReachablePhone(userWorkspace: UserWorkspaceEntity): string | null {
    if (
      !isNonEmpty(userWorkspace.whatsappPhoneE164) ||
      userWorkspace.whatsappStatus === 'PAUSED' ||
      userWorkspace.whatsappStatus === 'BLOCKED'
    ) {
      // Simulator mode: a lane whose userWorkspace has no bound number still
      // replies to the lab phone that started the turn.
      return getChatSimulationPhone();
    }

    const lastInboundAt = userWorkspace.whatsappLastInboundAt
      ? new Date(userWorkspace.whatsappLastInboundAt).getTime()
      : 0;

    if (Date.now() - lastInboundAt > CUSTOMER_SERVICE_WINDOW_MS) {
      this.debug('outside-24h-window', { userWorkspaceId: userWorkspace.id });

      return getChatSimulationPhone();
    }

    return userWorkspace.whatsappPhoneE164.replace(/\D/g, '');
  }

  private async getPendingQuestion(
    threadId: string,
  ): Promise<{ toolCallId: string; questions: AskQuestionItem[] } | null> {
    const pending = await this.getPendingToolCallPart(
      threadId,
      '%ask_question%',
    );

    // One question per call now, so a WhatsApp reply answers the single
    // question the call asked
    const question = (pending?.toolOutput as StoredToolOutput)?.result
      ?.question;

    if (!pending || !question) {
      return null;
    }

    return { toolCallId: pending.toolCallId, questions: [question] };
  }

  // WhatsApp has no approval card, so a proposed call is answered in words.
  // Without this the thread stays parked on the proposal and every later
  // message is queued behind it.
  private async getPendingProposal(
    threadId: string,
  ): Promise<{ toolCallId: string; proposal: ProposedToolCall } | null> {
    const pending = await this.getPendingToolCallPart(
      threadId,
      '%propose_tool_call%',
    );

    const proposal = (
      pending?.toolOutput as { result?: { proposal?: ProposedToolCall } } | null
    )?.result?.proposal;

    if (!pending || !proposal) {
      return null;
    }

    return { toolCallId: pending.toolCallId, proposal };
  }

  // A form cannot be filled in a chat, so it is dropped rather than left
  // parked: the message that arrived instead runs as a new turn.
  private async getPendingFormToolCallId(
    threadId: string,
  ): Promise<string | null> {
    const pending = await this.getPendingToolCallPart(
      threadId,
      '%request_form%',
    );

    return pending?.toolCallId ?? null;
  }

  private async getPendingToolCallPart(
    threadId: string,
    typePattern: string,
  ): Promise<{ toolCallId: string; toolOutput: unknown } | null> {
    const threadRows: Array<{ pendingToolCallId: string | null }> =
      await this.dataSource.query(
        `SELECT "pendingToolCallId" FROM core."agentChatThread" WHERE id = $1`,
        [threadId],
      );

    const toolCallId = threadRows[0]?.pendingToolCallId;

    if (!isNonEmpty(toolCallId)) {
      return null;
    }

    const partRows: Array<{ toolOutput: unknown }> =
      await this.dataSource.query(
        `SELECT "toolOutput" FROM core."agentMessagePart"
       WHERE "toolCallId" = $1 AND type LIKE $2 LIMIT 1`,
        [toolCallId, typePattern],
      );

    return partRows[0]
      ? { toolCallId, toolOutput: partRows[0].toolOutput }
      : null;
  }

  // A TIME wait (wait_for_duration) suspends the turn with no assistant text
  // until resumeAt. Reading it lets the poller hold the chat open instead of
  // timing out while the agent is deliberately paused.
  private async getPendingWaitResumeAt(threadId: string): Promise<Date | null> {
    const threadRows: Array<{ pendingToolCallId: string | null }> =
      await this.dataSource.query(
        `SELECT "pendingToolCallId" FROM core."agentChatThread" WHERE id = $1`,
        [threadId],
      );

    const toolCallId = threadRows[0]?.pendingToolCallId;

    if (!isNonEmpty(toolCallId)) {
      return null;
    }

    const partRows: Array<{ toolOutput: unknown }> =
      await this.dataSource.query(
        `SELECT "toolOutput" FROM core."agentMessagePart"
       WHERE "toolCallId" = $1 AND type LIKE '%wait_for_duration%' LIMIT 1`,
        [toolCallId],
      );

    const wait = (
      partRows[0]?.toolOutput as {
        result?: { wait?: { type?: string; resumeAt?: string } };
      } | null
    )?.result?.wait;

    if (wait?.type !== 'TIME' || !isNonEmpty(wait.resumeAt)) {
      return null;
    }

    const resumeAt = new Date(wait.resumeAt);

    return Number.isNaN(resumeAt.getTime()) ? null : resumeAt;
  }

  // After a restart two waiters can hold the same answer: only one sends it
  private async wasDelivered(reply: ReplyOutcome): Promise<boolean> {
    return (
      'messageId' in reply &&
      !(await this.agentChatStreamingService.claimDelivery(reply.messageId))
    );
  }

  private async waitForReply({
    threadId,
    since,
    timeoutMs = REPLY_TIMEOUT_MS,
    stopWhenDead = false,
    recoverFor,
    turnStreamId: knownStreamId = null,
    turnId = null,
  }: {
    threadId: string;
    since: Date;
    timeoutMs?: number;
    stopWhenDead?: boolean;
    recoverFor?: { workspaceId: string; userWorkspaceId: string };
    turnStreamId?: string | null;
    // Known turn: a queued message's reply must not be taken for this one's
    turnId?: string | null;
  }): Promise<ReplyOutcome> {
    const deadline = Date.now() + timeoutMs;
    let turnStreamId = knownStreamId;
    let lastStreamAt = Date.now();

    while (Date.now() < deadline) {
      await sleep(POLL_INTERVAL_MS);

      const threadRows: Array<{ activeStreamId: string | null }> =
        await this.dataSource.query(
          `SELECT "activeStreamId" FROM core."agentChatThread" WHERE id = $1`,
          [threadId],
        );

      const activeStreamId = threadRows[0]?.activeStreamId ?? null;

      if (isNonEmpty(activeStreamId)) {
        // A restart may have replaced the stream this turn started on
        turnStreamId =
          turnStreamId === null || turnStreamId === activeStreamId
            ? activeStreamId
            : await this.agentChatStreamingService.followResumedStream(
                turnStreamId,
              );

        const interrupted =
          recoverFor !== undefined
            ? await this.agentChatStreamingService.reapDeadStream({
                thread: { id: threadId, activeStreamId },
                workspaceId: recoverFor.workspaceId,
              })
            : null;

        if (recoverFor !== undefined && interrupted !== null) {
          await this.agentChatStreamingService.recoverInterruptedTurn({
            threadId,
            ...recoverFor,
            hasTitle: true,
            deadStreamId: activeStreamId,
          });

          // The rows below may still show the answer that was cut off
          continue;
        }

        lastStreamAt = Date.now();
      }

      const assistantRows: Array<{ id: string }> = await this.dataSource.query(
        `SELECT id FROM core."agentMessage"
         WHERE "threadId" = $1 AND role = 'assistant' AND "createdAt" > $2
           AND ($3::uuid IS NULL OR "turnId" = $3::uuid)
         ORDER BY "createdAt" DESC LIMIT 1`,
        [threadId, since, turnId],
      );

      if (assistantRows.length === 0) {
        // A wait_for_duration pause parks the turn with no text. Stop holding
        // the chat open: the resume job delivers the reply when the wait ends.
        const pendingResumeAt = await this.getPendingWaitResumeAt(threadId);

        if (pendingResumeAt) {
          return {
            kind: 'waiting',
            resumeAt: pendingResumeAt,
            text: null,
            files: [],
          };
        }

        if (stopWhenDead && Date.now() - lastStreamAt > DEAD_TURN_MS) {
          return { kind: 'timeout', isDead: true, turnStreamId };
        }

        continue;
      }

      const parts: Array<{
        type: string;
        textContent: string | null;
        toolOutput: unknown;
      }> = await this.dataSource.query(
        `SELECT type, "textContent", "toolOutput" FROM core."agentMessagePart"
         WHERE "messageId" = $1 ORDER BY "orderIndex" ASC`,
        [assistantRows[0].id],
      );

      const text = parts
        .filter((part) => part.type === 'text' && isNonEmpty(part.textContent))
        .map((part) => part.textContent as string)
        .join('\n\n')
        .trim();

      // Screenshots the computer tool took during the turn. The model saw
      // them as image parts; the recruiter on WhatsApp should see them too.
      const files = parts
        .filter((part) => part.type.startsWith('tool-'))
        .flatMap((part) => extractImageFilesFromToolOutput(part.toolOutput));

      // A queued message starts the moment this turn ends, so the thread may
      // never look idle: another turn's stream also means this one is done
      const streamDone =
        !isNonEmpty(activeStreamId) || activeStreamId !== turnStreamId;

      // The turn parked on ask_question. The question is the reply: without
      // this the poller waits out the full timeout and the recruiter sees
      // nothing at all. Checked before the text so a line the model wrote
      // alongside the call cannot swallow the options.
      const pendingQuestion = await this.getPendingQuestion(threadId);

      if (pendingQuestion) {
        return {
          kind: 'question',
          text: [text, renderPendingQuestionPrompt(pendingQuestion.questions)]
            .filter(isNonEmpty)
            .join('\n\n'),
          files,
          messageId: assistantRows[0].id,
        };
      }

      // A proposed call parks the turn the same way. WhatsApp has no approval
      // card, so the proposal is rendered as a yes/no prompt; without this the
      // poller waits out the timeout and the thread stays parked.
      const pendingProposal = await this.getPendingProposal(threadId);

      if (pendingProposal) {
        return {
          kind: 'proposal',
          text: [text, renderPendingProposalPrompt(pendingProposal.proposal)]
            .filter(isNonEmpty)
            .join('\n\n'),
          files,
          messageId: assistantRows[0].id,
        };
      }

      if ((isNonEmpty(text) || files.length > 0) && streamDone) {
        return {
          kind: 'reply',
          text: text ?? '',
          files,
          messageId: assistantRows[0].id,
        };
      }

      // The turn paused on a wait. If the model wrote a line alongside the
      // call, that is the acknowledgement; otherwise the chat stays silent
      // until the resume job sends the real reply.
      const pendingResumeAt = await this.getPendingWaitResumeAt(threadId);

      if (pendingResumeAt) {
        return {
          kind: 'waiting',
          resumeAt: pendingResumeAt,
          text: isNonEmpty(text) ? text : null,
          files,
        };
      }
    }

    return { kind: 'timeout', isDead: false, turnStreamId };
  }

  // A5: project-thread messages carry the project name and its link, built
  // from the thread's project rather than guessed from the reply text
  private async deliverReply({
    to,
    workspace,
    recruiterId,
    project,
    threadId,
    replyToMessageId,
    routedBy,
    text,
    files = [],
    isPlainText = false,
  }: DeliveryTarget & {
    text: string;
    files?: WhatsappReplyFile[];
    isPlainText?: boolean;
  }): Promise<void> {
    // Record references are stripped on both paths: the plain-text path still
    // carries model prose (a question reply), not just our own strings.
    const formatted = isPlainText
      ? stripRecordReferences(text)
      : formatForWhatsapp(text);
    const projectUrl = project
      ? this.workspaceDomainsService
          .buildWorkspaceURL({
            workspace,
            pathname: `/objects/projects/${project.id}`,
          })
          .toString()
      : null;

    if (isNonEmpty(formatted)) {
      const body = buildProjectReply({ formatted, project, projectUrl });
      const duplicate = await this.agentMessageLogService.hasRecentOutboundText(
        {
          workspaceId: workspace.id,
          threadId,
          text: body,
        },
      );

      if (!duplicate) {
        await this.sendAndLog({
          to,
          body,
          workspaceId: workspace.id,
          recruiterId,
          project,
          threadId,
          replyToMessageId,
          routedBy,
        });
      }
    }

    await this.sendReplyFiles({
      to,
      files,
      workspaceId: workspace.id,
      recruiterId,
      project,
      threadId,
      replyToMessageId,
      routedBy,
    });
  }

  // Screenshots the computer tool took are AgentChat files. They go out as
  // WhatsApp images after the text, so the recruiter sees what the agent saw.
  private async sendReplyFiles({
    to,
    files,
    workspaceId,
    recruiterId,
    project,
    threadId,
    replyToMessageId,
    routedBy,
  }: {
    to: string;
    files: WhatsappReplyFile[];
    workspaceId: string;
    recruiterId: string | null;
    project: ProjectSummary | null;
    threadId: string | null;
    replyToMessageId: string | null;
    routedBy: AgentMessageRoute;
  }): Promise<void> {
    const seenFileIds = new Set<string>();

    for (const file of files) {
      if (seenFileIds.has(file.fileId)) {
        continue;
      }

      seenFileIds.add(file.fileId);

      try {
        // A reply can be delivered more than once (delivery job + webhook
        // handler). Text is deduped in deliverReply; images need the same
        // guard or the recruiter gets the same screenshot several times.
        const duplicate =
          await this.agentMessageLogService.hasRecentOutboundText({
            workspaceId,
            threadId,
            text: `[image: ${file.filename}]`,
          });

        if (duplicate) {
          continue;
        }

        const content = await this.fileService.getFileContentById({
          fileId: file.fileId,
          workspaceId,
          fileFolder: FileFolder.AgentChat,
        });

        if (!content) {
          this.logger.warn(
            `WhatsApp reply file ${file.fileId} could not be loaded`,
          );
          continue;
        }

        const sent = await this.whatsappCloudSenderService.sendMedia({
          to,
          kind: 'image',
          buffer: content.buffer,
          filename: file.filename,
          mimeType: content.mimeType || file.mimeType,
        });

        if (!sent) {
          continue;
        }

        await this.agentMessageLogService.log({
          workspaceId,
          direction: 'out',
          recruiterId,
          projectId: project?.id ?? null,
          phoneFrom: this.agentDisplayPhone,
          phoneTo: `+${to.replace(/\D/g, '')}`,
          text: `[image: ${file.filename}]`,
          externalMessageId: sent.messageId,
          messageObj: { threadId, replyToMessageId, routedBy },
        });
      } catch (error) {
        this.logger.warn(
          `Failed to send WhatsApp reply file ${file.filename}: ${errorMessage(error)}`,
        );
      }
    }
  }

  private async sendAndLog({
    to,
    body,
    workspaceId,
    recruiterId,
    project,
    threadId,
    replyToMessageId,
    routedBy,
  }: {
    to: string;
    body: string;
    workspaceId: string;
    recruiterId: string | null;
    project: ProjectSummary | null;
    threadId: string | null;
    replyToMessageId: string | null;
    routedBy: AgentMessageRoute;
  }): Promise<void> {
    const sentChunks = await this.whatsappCloudSenderService.sendText(to, body);

    // A1: one row per chunk, so a swipe-reply to any chunk finds its project
    for (const chunk of sentChunks) {
      await this.agentMessageLogService.log({
        workspaceId,
        direction: 'out',
        recruiterId,
        projectId: project?.id ?? null,
        phoneFrom: this.agentDisplayPhone,
        phoneTo: `+${to.replace(/\D/g, '')}`,
        text: chunk.text,
        externalMessageId: chunk.messageId,
        messageObj: { threadId, replyToMessageId, routedBy },
      });
    }
  }

  private debug(event: string, data: Record<string, unknown>): void {
    try {
      appendFileSync(
        DEBUG_LOG_PATH,
        `${new Date().toISOString()} ${event} ${JSON.stringify(data)}\n`,
      );
    } catch {
      // debugging output must never break message handling
    }
  }
}

type DeliveryTarget = {
  to: string;
  workspace: WorkspaceEntity;
  recruiterId: string | null;
  project: ProjectSummary | null;
  threadId: string | null;
  replyToMessageId: string | null;
  routedBy: AgentMessageRoute;
};
