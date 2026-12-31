import { Injectable, Logger } from '@nestjs/common';
import { InjectDataSource, InjectRepository } from '@nestjs/typeorm';

import { randomUUID } from 'crypto';
import { DataSource, Repository } from 'typeorm';

import { FileFolder } from 'twenty-shared/types';

import { FileService } from 'src/engine/core-modules/file/services/file.service';
import { UserWorkspaceEntity } from 'src/engine/core-modules/user-workspace/user-workspace.entity';
import { WorkspaceEntity } from 'src/engine/core-modules/workspace/workspace.entity';
import { AgentMessageLogService } from 'src/engine/core-modules/whatsapp-agent/agent-message-log.service';
import { WhatsappAgentMediaService } from 'src/engine/core-modules/whatsapp-agent/whatsapp-agent-media.service';
import { WhatsappCloudSenderService } from 'src/engine/core-modules/whatsapp-agent/whatsapp-cloud-sender.service';
import {
  buildAnswer,
  errorMessage,
  extractMedia,
  extractText,
  formatForWhatsapp,
  isNonEmpty,
  renderPendingQuestionPrompt,
  stripRecordReferences,
  type WhatsappInboundMessage,
  type WhatsappReplyFile,
} from 'src/engine/core-modules/whatsapp-agent/utils/whatsapp-agent-reply.util';
import { AiBillingService } from 'src/engine/metadata-modules/ai/ai-billing/services/ai-billing.service';
import { AgentChatStreamingService } from 'src/engine/metadata-modules/ai/ai-chat/services/agent-chat-streaming.service';
import { AgentChatService } from 'src/engine/metadata-modules/ai/ai-chat/services/agent-chat.service';
import { AiModelRegistryService } from 'src/engine/metadata-modules/ai/ai-models/services/ai-model-registry.service';
import type { AskQuestionItem } from 'twenty-shared/ai';

import { ClientAgentRouterService } from './client-agent-router.service';
import { ClientLaneGuardService } from './services/client-lane-guard.service';
import { ClientReplyService } from './services/client-reply.service';
import { type ClientReply } from './utils/read-client-reply.util';
import { WhatsappLaneIdentityService } from 'src/engine/core-modules/whatsapp-agent/whatsapp-lane-identity.service';
import { WhatsappLeadIntakeService } from 'src/engine/core-modules/whatsapp-agent/whatsapp-lead-intake.service';
import { isChatSimulationEnabled } from 'src/engine/core-modules/arx-chat/utils/chat-simulation.util';
import { getChatSimulationPhone } from 'src/engine/core-modules/whatsapp-agent/whatsapp-simulation-context';

const REPLY_TIMEOUT_MS = 240_000;
const POLL_INTERVAL_MS = 2_000;

type StoredToolOutput = { result?: { question?: AskQuestionItem } } | null;

type ClientReplyOutcome =
  | { kind: 'reply'; reply: ClientReply }
  // `prompt` is the question with its options, numbered for the answer
  | { kind: 'question'; reply: ClientReply; prompt: string }
  | { kind: 'timeout' };

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

// A client asking to stop is honoured before any agent turn runs.
const OPT_OUT_PATTERN =
  /^(stop|unsubscribe|opt out|opt-out|do not message|don't message|dont message|remove me)\b/i;

// Every client contact's number lands here, including contacts who have no
// login yet, so they get an answer instead of silence
const NOT_SET_UP_REPLY =
  'This chat is not set up for you yet. Please contact your recruiter directly and ask them to connect you.';

const isOptOutMessage = (text?: string | null): boolean =>
  typeof text === 'string' && OPT_OUT_PATTERN.test(text.trim());

// The client lane: inbound WhatsApp messages from client contacts, routed to
// the client's own project threads and answered with the client prompt and
// client tool allowlist. It never writes to candidates.
@Injectable()
export class ClientAgentService {
  private readonly logger = new Logger(ClientAgentService.name);

  private readonly agentPhoneNumberId =
    process.env.FACEBOOK_WHATSAPP_PHONE_NUMBER_ID?.trim() ?? '';
  private readonly agentDisplayPhone =
    this.agentPhoneNumberId || 'whatsapp-client-agent';

  constructor(
    private readonly agentChatStreamingService: AgentChatStreamingService,
    private readonly agentChatService: AgentChatService,
    private readonly aiModelRegistryService: AiModelRegistryService,
    private readonly aiBillingService: AiBillingService,
    private readonly whatsappCloudSenderService: WhatsappCloudSenderService,
    private readonly whatsappAgentMediaService: WhatsappAgentMediaService,
    private readonly agentMessageLogService: AgentMessageLogService,
    private readonly clientAgentRouterService: ClientAgentRouterService,
    private readonly clientLaneGuardService: ClientLaneGuardService,
    @InjectRepository(UserWorkspaceEntity)
    private readonly userWorkspaceRepository: Repository<UserWorkspaceEntity>,
    @InjectRepository(WorkspaceEntity)
    private readonly workspaceRepository: Repository<WorkspaceEntity>,
    @InjectDataSource()
    private readonly dataSource: DataSource,
    private readonly fileService: FileService,
    private readonly clientReplyService: ClientReplyService,
    private readonly whatsappLaneIdentityService?: WhatsappLaneIdentityService,
    private readonly whatsappLeadIntakeService?: WhatsappLeadIntakeService,
  ) {}

  async handleInbound({
    message,
    phoneE164,
    fromPhone,
    projectId,
  }: {
    message: WhatsappInboundMessage;
    phoneE164: string;
    fromPhone: string;
    projectId?: string | null;
  }): Promise<void> {
    try {
      await this.handleClientMessage({ message, phoneE164, fromPhone, projectId });
    } catch (error) {
      this.logger.error(
        `WhatsApp client inbound failed: ${errorMessage(error)}`,
      );
      await this.whatsappCloudSenderService.sendText(
        fromPhone,
        'Sorry — something went wrong on my side. Try again in a moment.',
      );
    }
  }

  private async handleClientMessage({
    message,
    phoneE164,
    fromPhone,
    projectId,
  }: {
    message: WhatsappInboundMessage;
    phoneE164: string;
    fromPhone: string;
    projectId?: string | null;
  }): Promise<void> {
    const identity = this.whatsappLaneIdentityService
      ? await this.whatsappLaneIdentityService.resolveClient({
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
      // A client who came in over WhatsApp has no login: their messages keep
      // going to the request they made
      if (
        this.whatsappLeadIntakeService &&
        (await this.whatsappLeadIntakeService.isIntakeLead(phoneE164))
      ) {
        await this.whatsappLeadIntakeService.handleUnknownNumber({
          message,
          phoneE164,
          fromPhone,
        });

        return;
      }

      this.logger.warn(`Client phone ${phoneE164} has no bound user workspace`);
      await this.whatsappCloudSenderService.sendText(
        fromPhone,
        NOT_SET_UP_REPLY,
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
      return;
    }

    const clientContact =
      await this.agentMessageLogService.findClientContactByPhone(
        workspace.id,
        phoneE164,
      );

    if (!clientContact) {
      this.logger.warn(
        `No client contact for phone ${phoneE164} in workspace ${workspace.id}`,
      );
      await this.whatsappCloudSenderService.sendText(
        fromPhone,
        NOT_SET_UP_REPLY,
      );

      return;
    }

    const wamid = isNonEmpty(message.id) ? message.id : null;

    if (
      wamid &&
      (await this.agentMessageLogService.existsByExternalMessageId(
        workspace.id,
        wamid,
      ))
    ) {
      return;
    }

    // A client who said "stop" is not messaged again until a recruiter clears
    // the flag. Inbound is still logged so the recruiter can see the reply.
    if (
      await this.clientLaneGuardService.isOptedOut({
        workspaceId: workspace.id,
        clientContactId: clientContact.id,
      })
    ) {
      await this.agentMessageLogService.log({
        workspaceId: workspace.id,
        direction: 'in',
        recruiterId: null,
        projectId: null,
        phoneFrom: phoneE164,
        phoneTo: this.agentDisplayPhone,
        text: extractText(message) ?? '[message while opted out]',
        externalMessageId: wamid,
        messageObj: { threadId: null, replyToMessageId: null, routedBy: 'desk' },
        lane: 'client',
        clientContactId: clientContact.id,
      });

      return;
    }

    if (isOptOutMessage(extractText(message))) {
      await this.clientLaneGuardService.optOut({
        workspaceId: workspace.id,
        clientContactId: clientContact.id,
      });
      await this.sendAndLog({
        to: fromPhone,
        body: "Understood — I won't message you again. Reply here if you want to restart.",
        workspaceId: workspace.id,
        projectId: null,
        threadId: null,
        replyToMessageId: wamid,
        routedBy: 'desk',
        clientContactId: clientContact.id,
      });

      return;
    }

    this.clientLaneGuardService.audit({
      workspaceId: workspace.id,
      action: 'INBOUND',
      clientContactId: clientContact.id,
    });

    const replyToMessageId = isNonEmpty(message.context?.id)
      ? message.context.id
      : null;
    const text = extractText(message);
    const media = extractMedia(message);

    if (!isNonEmpty(text) && !media) {
      await this.agentMessageLogService.log({
        workspaceId: workspace.id,
        direction: 'in',
        recruiterId: null,
        projectId: null,
        phoneFrom: phoneE164,
        phoneTo: this.agentDisplayPhone,
        text: `[${message.type ?? 'unsupported'} message]`,
        externalMessageId: wamid,
        messageObj: { threadId: null, replyToMessageId, routedBy: 'desk' },
        lane: 'client',
        clientContactId: clientContact.id,
      });
      await this.sendAndLog({
        to: fromPhone,
        body: "I can't read that kind of message yet — send it as text, a PDF, an image or a voice note.",
        workspaceId: workspace.id,
        projectId: null,
        threadId: null,
        replyToMessageId: wamid,
        routedBy: 'desk',
        clientContactId: clientContact.id,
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
        recruiterId: null,
        projectId: null,
        phoneFrom: phoneE164,
        phoneTo: this.agentDisplayPhone,
        text: `[${media.kind}: ${media.filename}]`,
        externalMessageId: wamid,
        messageObj: { threadId: null, replyToMessageId, routedBy: 'desk' },
        lane: 'client',
        clientContactId: clientContact.id,
      });
      await this.sendAndLog({
        to: fromPhone,
        body: "I couldn't open that file — try sending it again.",
        workspaceId: workspace.id,
        projectId: null,
        threadId: null,
        replyToMessageId: wamid,
        routedBy: 'desk',
        clientContactId: clientContact.id,
      });

      return;
    }

    const turnText = isNonEmpty(attachment?.text)
      ? attachment.text
      : isNonEmpty(text)
        ? text
        : `Attached file: ${media?.filename ?? 'file'}`;
    const fileAttachments = attachment?.fileAttachments ?? [];

    const route = await this.clientAgentRouterService.route({
      workspaceId: workspace.id,
      userWorkspaceId: userWorkspace.id,
      clientContactId: clientContact.id,
      text: turnText,
      replyToMessageId,
      ...(projectId ? { projectId } : {}),
    });

    await this.agentMessageLogService.log({
      workspaceId: workspace.id,
      direction: 'in',
      recruiterId: null,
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
      lane: 'client',
      clientContactId: clientContact.id,
    });

    if (!identity?.simulated) {
      await this.userWorkspaceRepository.update(userWorkspace.id, {
        whatsappLastInboundAt: new Date(),
      });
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

    const pendingQuestion = await this.getPendingQuestion(threadId);

    if (pendingQuestion) {
      const answer = buildAnswer(turnText, pendingQuestion.questions);

      if (answer === null) {
        await this.deliverReply({
          to: fromPhone,
          workspaceId: workspace.id,
          projectId: route.project?.id ?? null,
          threadId,
          replyToMessageId: wamid,
          routedBy: route.routedBy,
          clientContactId: clientContact.id,
          text: renderPendingQuestionPrompt(pendingQuestion.questions),
          isPlainText: true,
        });

        return;
      }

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

      if (answeredReply.kind !== 'timeout') {
        await this.deliverAgentReply({
          outcome: answeredReply,
          workspace,
          phoneE164,
          to: fromPhone,
          projectId: route.project?.id ?? null,
          threadId,
          replyToMessageId: wamid,
          routedBy: route.routedBy,
          clientContactId: clientContact.id,
        });
      }

      return;
    }

    const streamResult = await this.agentChatStreamingService.streamAgentChat({
      threadId,
      userWorkspaceId: userWorkspace.id,
      workspace,
      text: turnText,
      browsingContext: {
        type: 'whatsapp',
        lane: 'client',
        clientContactId: clientContact.id,
        simulation: isChatSimulationEnabled(),
        phone: getChatSimulationPhone(),
      },
      messageId: randomUUID(),
      fileAttachments,
    });

    if (streamResult.queued) {
      return;
    }

    const reply = await this.waitForReply({ threadId, since: startedAt });

    if (reply.kind === 'timeout') {
      await this.deliverReply({
        to: fromPhone,
        workspaceId: workspace.id,
        projectId: route.project?.id ?? null,
        threadId,
        replyToMessageId: wamid,
        routedBy: route.routedBy,
        clientContactId: clientContact.id,
        text: 'Still working on this — I will send the answer here as soon as it is ready.',
        isPlainText: true,
      });

      return;
    }

    await this.deliverAgentReply({
      outcome: reply,
      workspace,
      phoneE164,
      to: fromPhone,
      projectId: route.project?.id ?? null,
      threadId,
      replyToMessageId: wamid,
      routedBy: route.routedBy,
      clientContactId: clientContact.id,
    });
  }

  // Sends what the agent wrote, once. The question and its options go out as
  // they are: the answer is matched to them by number.
  private async deliverAgentReply({
    outcome,
    workspace,
    phoneE164,
    ...delivery
  }: Omit<
    Parameters<ClientAgentService['deliverReply']>[0],
    'workspaceId' | 'text' | 'files' | 'isPlainText'
  > & {
    outcome: Exclude<ClientReplyOutcome, { kind: 'timeout' }>;
    workspace: WorkspaceEntity;
    phoneE164: string;
  }): Promise<void> {
    const { reply } = outcome;

    if (!(await this.clientReplyService.claim(reply.messageId))) {
      return;
    }

    const text = await this.clientReplyService.improve({
      workspace,
      phoneE164,
      reply,
    });

    await this.deliverReply({
      ...delivery,
      workspaceId: workspace.id,
      text:
        outcome.kind === 'question'
          ? [text, outcome.prompt].filter(isNonEmpty).join('\n\n')
          : text,
      files: reply.files,
      isPlainText: outcome.kind === 'question',
    });
  }

  private async ingestInboundMedia({
    media,
    workspaceId,
    userWorkspaceId,
  }: {
    media: NonNullable<ReturnType<typeof extractMedia>>;
    workspaceId: string;
    userWorkspaceId: string;
  }): Promise<{
    text: string | null;
    fileAttachments: Array<{ id: string; filename: string }>;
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

    const partRows: Array<{ toolOutput: unknown }> =
      await this.dataSource.query(
        `SELECT "toolOutput" FROM core."agentMessagePart"
         WHERE "toolCallId" = $1 AND type LIKE '%ask_question%' LIMIT 1`,
        [toolCallId],
      );

    const question = (partRows[0]?.toolOutput as StoredToolOutput)?.result
      ?.question;

    if (!question) {
      return null;
    }

    return { toolCallId, questions: [question] };
  }

  private async waitForReply({
    threadId,
    since,
    timeoutMs = REPLY_TIMEOUT_MS,
  }: {
    threadId: string;
    since: Date;
    timeoutMs?: number;
  }): Promise<ClientReplyOutcome> {
    const deadline = Date.now() + timeoutMs;
    let firstPass = true;

    while (Date.now() < deadline) {
      if (!firstPass) {
        await sleep(POLL_INTERVAL_MS);
      }

      firstPass = false;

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
        continue;
      }

      const reply = await this.clientReplyService.read(assistantRows[0].id);
      const streamDone = !isNonEmpty(threadRows[0]?.activeStreamId);
      const pendingQuestion = await this.getPendingQuestion(threadId);

      if (pendingQuestion) {
        return {
          kind: 'question',
          reply,
          prompt: renderPendingQuestionPrompt(pendingQuestion.questions),
        };
      }

      if ((isNonEmpty(reply.text) || reply.files.length > 0) && streamDone) {
        return { kind: 'reply', reply };
      }
    }

    return { kind: 'timeout' };
  }

  private async deliverReply({
    to,
    workspaceId,
    projectId,
    threadId,
    replyToMessageId,
    routedBy,
    clientContactId,
    text,
    files = [],
    isPlainText = false,
  }: {
    to: string;
    workspaceId: string;
    projectId: string | null;
    threadId: string | null;
    replyToMessageId: string | null;
    routedBy: 'swipe_reply' | 'pending_question' | 'name_match' | 'decision' | 'focus' | 'desk';
    clientContactId: string;
    text: string;
    files?: WhatsappReplyFile[];
    isPlainText?: boolean;
  }): Promise<void> {
    const formatted = isPlainText
      ? stripRecordReferences(text)
      : formatForWhatsapp(text);

    if (isNonEmpty(formatted)) {
      await this.sendAndLog({
        to,
        body: formatted,
        workspaceId,
        projectId,
        threadId,
        replyToMessageId,
        routedBy,
        clientContactId,
      });
    }

    for (const file of files) {
      try {
        const content = await this.fileService.getFileContentById({
          fileId: file.fileId,
          workspaceId,
          fileFolder: FileFolder.AgentChat,
        });

        if (!content) {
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
          recruiterId: null,
          projectId,
          phoneFrom: this.agentDisplayPhone,
          phoneTo: `+${to.replace(/\D/g, '')}`,
          text: `[image: ${file.filename}]`,
          externalMessageId: sent.messageId,
          messageObj: { threadId, replyToMessageId, routedBy },
          lane: 'client',
          clientContactId,
        });
      } catch (error) {
        this.logger.warn(
          `Failed to send WhatsApp client reply file ${file.filename}: ${errorMessage(error)}`,
        );
      }
    }
  }

  private async sendAndLog({
    to,
    body,
    workspaceId,
    projectId,
    threadId,
    replyToMessageId,
    routedBy,
    clientContactId,
  }: {
    to: string;
    body: string;
    workspaceId: string;
    projectId: string | null;
    threadId: string | null;
    replyToMessageId: string | null;
    routedBy: 'swipe_reply' | 'pending_question' | 'name_match' | 'decision' | 'focus' | 'desk';
    clientContactId: string;
  }): Promise<void> {
    const sentChunks = await this.whatsappCloudSenderService.sendText(to, body);

    if (sentChunks.length > 0 && replyToMessageId) {
      void this.whatsappCloudSenderService.markAsRead(replyToMessageId);
    }

    for (const chunk of sentChunks) {
      await this.agentMessageLogService.log({
        workspaceId,
        direction: 'out',
        recruiterId: null,
        projectId,
        phoneFrom: this.agentDisplayPhone,
        phoneTo: `+${to.replace(/\D/g, '')}`,
        text: chunk.text,
        externalMessageId: chunk.messageId,
        messageObj: { threadId, replyToMessageId, routedBy },
        lane: 'client',
        clientContactId,
      });
    }
  }
}
