import { Injectable, Logger } from '@nestjs/common';
import { InjectDataSource, InjectRepository } from '@nestjs/typeorm';

import { randomUUID } from 'crypto';
import { appendFileSync } from 'fs';
import { DataSource, Repository } from 'typeorm';

import { UserWorkspaceEntity } from 'src/engine/core-modules/user-workspace/user-workspace.entity';
import { WorkspaceEntity } from 'src/engine/core-modules/workspace/workspace.entity';
import { AiBillingService } from 'src/engine/metadata-modules/ai/ai-billing/services/ai-billing.service';
import { AgentChatStreamingService } from 'src/engine/metadata-modules/ai/ai-chat/services/agent-chat-streaming.service';
import { WorkspaceDomainsService } from 'src/engine/core-modules/domain/workspace-domains/services/workspace-domains.service';
import { AiModelRegistryService } from 'src/engine/metadata-modules/ai/ai-models/services/ai-model-registry.service';
import type { AskQuestionItem } from 'twenty-shared/ai';

import {
  AgentMessageLogService,
  type AgentMessageRoute,
} from './agent-message-log.service';
import { WhatsappCloudSenderService } from './whatsapp-cloud-sender.service';
import {
  type ProjectSummary,
  WhatsappAgentRouterService,
} from './whatsapp-agent-router.service';
import {
  buildAnswer,
  buildProjectReply,
  errorMessage,
  extractText,
  formatForWhatsapp,
  isNonEmpty,
  renderPendingQuestionPrompt,
  type WhatsappInboundMessage,
} from './utils/whatsapp-agent-reply.util';
import { createWhatsappSignupRef } from './utils/whatsapp-signup-ref.util';

const REPLY_TIMEOUT_MS = 240_000;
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

// What the poller found: a finished reply, a deliberate pause, or a timeout
type ReplyOutcome =
  | { kind: 'reply'; text: string }
  // text is whatever the model wrote alongside the wait call, if anything
  | { kind: 'waiting'; resumeAt: Date; text: string | null }
  | { kind: 'timeout' };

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
    private readonly aiModelRegistryService: AiModelRegistryService,
    private readonly aiBillingService: AiBillingService,
    private readonly workspaceDomainsService: WorkspaceDomainsService,
    private readonly whatsappCloudSenderService: WhatsappCloudSenderService,
    private readonly agentMessageLogService: AgentMessageLogService,
    private readonly whatsappAgentRouterService: WhatsappAgentRouterService,
    @InjectRepository(UserWorkspaceEntity)
    private readonly userWorkspaceRepository: Repository<UserWorkspaceEntity>,
    @InjectRepository(WorkspaceEntity)
    private readonly workspaceRepository: Repository<WorkspaceEntity>,
    @InjectDataSource()
    private readonly dataSource: DataSource,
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
      await this.handleRecruiterMessage({ message, phoneE164, fromPhone });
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
  }: {
    message: WhatsappInboundMessage;
    phoneE164: string;
    fromPhone: string;
  }): Promise<void> {
    const userWorkspace = await this.userWorkspaceRepository.findOne({
      where: { whatsappPhoneE164: phoneE164 },
    });

    if (!userWorkspace) {
      this.debug('unknown-phone', { phoneE164 });
      await this.sendSignupLink({ phoneE164, fromPhone });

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

    if (!isNonEmpty(text)) {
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
        body: 'I can only read text messages for now — voice notes and files are coming.',
        workspaceId: workspace.id,
        recruiterId,
        project: null,
        threadId: null,
        replyToMessageId: wamid,
        routedBy: 'desk',
      });

      return;
    }

    const route = await this.whatsappAgentRouterService.route({
      workspaceId: workspace.id,
      userWorkspace,
      recruiterId,
      text,
      replyToMessageId,
    });

    this.debug('inbound', {
      phoneE164,
      workspaceId: workspace.id,
      threadId: route.threadId,
      projectId: route.project?.id ?? null,
      routedBy: route.routedBy,
      text: text.slice(0, 120),
    });

    await this.agentMessageLogService.log({
      workspaceId: workspace.id,
      direction: 'in',
      recruiterId,
      projectId: route.project?.id ?? null,
      phoneFrom: phoneE164,
      phoneTo: this.agentDisplayPhone,
      text,
      externalMessageId: wamid,
      messageObj: {
        threadId: route.threadId,
        replyToMessageId,
        routedBy: route.routedBy,
      },
    });

    await this.userWorkspaceRepository.update(userWorkspace.id, {
      whatsappLastInboundAt: new Date(),
    });

    const threadId = route.threadId;
    const startedAt = new Date();
    const modelId = workspace.smartModel;

    this.aiModelRegistryService.validateModelAvailability(modelId, workspace);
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
      const answer = buildAnswer(text, pendingQuestion.questions);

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
      });

      if (answeredReply.kind === 'reply') {
        await this.deliverReply({
          ...deliveryTarget,
          text: answeredReply.text,
        });
      }

      return;
    }

    const streamResult = await this.agentChatStreamingService.streamAgentChat({
      threadId,
      userWorkspaceId: userWorkspace.id,
      workspace,
      text,
      // Marks the transport. It is persisted on the thread and replayed on
      // resumed turns, which is what keeps replies short after an ask_question.
      browsingContext: { type: 'whatsapp' },
      messageId: randomUUID(),
    });

    this.debug('queued', {
      threadId,
      queued: streamResult.queued,
      streamId: 'streamId' in streamResult ? streamResult.streamId : null,
    });

    const reply = await this.waitForReply({ threadId, since: startedAt });

    if (reply.kind === 'waiting') {
      // The agent is deliberately paused. Send whatever it wrote alongside the
      // wait call; the resume job sends the real reply when the wait ends.
      if (isNonEmpty(reply.text)) {
        await this.deliverReply({ ...deliveryTarget, text: reply.text });
      }

      return;
    }

    if (reply.kind === 'timeout') {
      await this.deliverReply({
        ...deliveryTarget,
        text: 'That took longer than I can hold the chat open. Try asking again in a moment.',
        isPlainText: true,
      });

      return;
    }

    await this.deliverReply({ ...deliveryTarget, text: reply.text });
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

    if (!recipient) {
      return { delivered: false };
    }

    const reply = await this.waitForReply({ threadId, since });

    if (reply.kind === 'waiting') {
      // The resumed turn paused again: send its own line if it wrote one, and
      // let the next resume deliver the real reply.
      if (isNonEmpty(reply.text)) {
        await this.deliverReply({
          to: recipient,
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
        });
      }

      return { delivered: isNonEmpty(reply.text) };
    }

    if (reply.kind !== 'reply') {
      return { delivered: false };
    }

    await this.deliverReply({
      to: recipient,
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
    });

    return { delivered: true };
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

    const startedAt = new Date();

    await this.agentChatStreamingService.streamAgentChat({
      threadId,
      userWorkspaceId,
      workspace,
      text,
      browsingContext: { type: 'whatsapp' },
      messageId: randomUUID(),
    });

    const recipient = this.getReachablePhone(userWorkspace);

    if (!recipient) {
      // The turn still runs; the recruiter sees it in the app
      return { delivered: false };
    }

    const reply = await this.waitForReply({ threadId, since: startedAt });

    if (reply.kind !== 'reply') {
      // A wait or a timeout leaves the reply to the resume job or the next turn
      return { delivered: false };
    }

    const recruiterId =
      await this.agentMessageLogService.findRecruiterWorkspaceMemberId(
        workspaceId,
        userWorkspace.userId,
      );

    await this.deliverReply({
      to: recipient,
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
    });

    return { delivered: true };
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

    if (!recipient) {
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

    await this.sendAndLog({
      to: recipient,
      body: `Now on: ${route.project.label}`,
      workspaceId,
      recruiterId,
      project: route.project,
      threadId: route.threadId,
      replyToMessageId: null,
      routedBy: 'agent',
    });

    return { sent: true, project: route.project, threadId: route.threadId };
  }

  // Free-form messages need the recruiter to have written in the last 24
  // hours; past that WhatsApp requires an approved template
  private getReachablePhone(userWorkspace: UserWorkspaceEntity): string | null {
    if (
      !isNonEmpty(userWorkspace.whatsappPhoneE164) ||
      userWorkspace.whatsappStatus === 'PAUSED' ||
      userWorkspace.whatsappStatus === 'BLOCKED'
    ) {
      return null;
    }

    const lastInboundAt = userWorkspace.whatsappLastInboundAt
      ? new Date(userWorkspace.whatsappLastInboundAt).getTime()
      : 0;

    if (Date.now() - lastInboundAt > CUSTOMER_SERVICE_WINDOW_MS) {
      this.debug('outside-24h-window', { userWorkspaceId: userWorkspace.id });

      return null;
    }

    return userWorkspace.whatsappPhoneE164.replace(/\D/g, '');
  }

  private async getPendingQuestion(
    threadId: string,
  ): Promise<{ toolCallId: string; questions: AskQuestionItem[] } | null> {
    const threadRows: Array<{ pendingToolCallId: string | null }> =
      await this.dataSource.query(
        `SELECT "pendingToolCallId" FROM core."agentChatThread" WHERE id = $1`,
        [threadId],
      );

    const toolCallId = threadRows[0]?.pendingToolCallId;

    if (!isNonEmpty(toolCallId)) {
      return null;
    }

    const partRows: Array<{ toolOutput: StoredToolOutput }> =
      await this.dataSource.query(
        `SELECT "toolOutput" FROM core."agentMessagePart"
         WHERE "toolCallId" = $1 AND type LIKE '%ask_question%' LIMIT 1`,
        [toolCallId],
      );

    // One question per call now, so a WhatsApp reply answers the single
    // question the call asked
    const question = partRows[0]?.toolOutput?.result?.question;

    if (!question) {
      return null;
    }

    return { toolCallId, questions: [question] };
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

  private async waitForReply({
    threadId,
    since,
  }: {
    threadId: string;
    since: Date;
  }): Promise<ReplyOutcome> {
    const deadline = Date.now() + REPLY_TIMEOUT_MS;

    while (Date.now() < deadline) {
      await sleep(POLL_INTERVAL_MS);

      const threadRows: Array<{ activeStreamId: string | null }> =
        await this.dataSource.query(
          `SELECT "activeStreamId" FROM core."agentChatThread" WHERE id = $1`,
          [threadId],
        );

      const assistantRows: Array<{ id: string }> = await this.dataSource.query(
        `SELECT id FROM core."agentMessage"
         WHERE "threadId" = $1 AND role = 'assistant' AND "createdAt" > $2
         ORDER BY "createdAt" DESC LIMIT 1`,
        [threadId, since],
      );

      if (assistantRows.length === 0) {
        // A wait_for_duration pause parks the turn with no text. Stop holding
        // the chat open: the resume job delivers the reply when the wait ends.
        const pendingResumeAt = await this.getPendingWaitResumeAt(threadId);

        if (pendingResumeAt) {
          return { kind: 'waiting', resumeAt: pendingResumeAt, text: null };
        }

        continue;
      }

      const parts: Array<{ type: string; textContent: string | null }> =
        await this.dataSource.query(
          `SELECT type, "textContent" FROM core."agentMessagePart"
           WHERE "messageId" = $1 ORDER BY "orderIndex" ASC`,
          [assistantRows[0].id],
        );

      const text = parts
        .filter((part) => part.type === 'text' && isNonEmpty(part.textContent))
        .map((part) => part.textContent as string)
        .join('\n\n')
        .trim();

      const streamDone = !isNonEmpty(threadRows[0]?.activeStreamId);

      if (isNonEmpty(text) && streamDone) {
        return { kind: 'reply', text };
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
        };
      }
    }

    return { kind: 'timeout' };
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
    isPlainText = false,
  }: DeliveryTarget & { text: string; isPlainText?: boolean }): Promise<void> {
    const formatted = isPlainText ? text : formatForWhatsapp(text);
    const projectUrl = project
      ? this.workspaceDomainsService
          .buildWorkspaceURL({
            workspace,
            pathname: `/objects/projects/${project.id}`,
          })
          .toString()
      : null;

    await this.sendAndLog({
      to,
      body: buildProjectReply({ formatted, project, projectUrl }),
      workspaceId: workspace.id,
      recruiterId,
      project,
      threadId,
      replyToMessageId,
      routedBy,
    });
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

  private async sendSignupLink({
    phoneE164,
    fromPhone,
  }: {
    phoneE164: string;
    fromPhone: string;
  }): Promise<void> {
    const frontendUrl = process.env.FRONTEND_URL?.trim();
    const signupRef = createWhatsappSignupRef(phoneE164);

    if (!frontendUrl || !signupRef) {
      await this.whatsappCloudSenderService.sendText(
        fromPhone,
        'Arxena is invite-only. Ask your admin to invite this number — they will need the email you sign in with.',
      );

      return;
    }

    const signupUrl = `${frontendUrl.replace(/\/$/, '')}/welcome?ref=${signupRef.ref}&sig=${signupRef.sig}`;

    await this.whatsappCloudSenderService.sendText(
      fromPhone,
      `Hey — I don't have an Arxena account for this number yet. Sign up (or sign in) here and I'll connect this WhatsApp to your workspace:\n\n${signupUrl}`,
    );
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
