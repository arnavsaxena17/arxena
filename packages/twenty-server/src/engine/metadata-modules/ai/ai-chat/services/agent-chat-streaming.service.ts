import { Injectable, Logger } from '@nestjs/common';

import { generateId } from 'ai';
import {
  type ExtendedFileUIPart,
  type ExtendedUIMessagePart,
  isExtendedFileUIPart,
} from 'twenty-shared/ai';
import { FileFolder } from 'twenty-shared/types';
import { isDefined } from 'twenty-shared/utils';
import { type FindOptionsWhere, In, IsNull, Like, Not } from 'typeorm';

import { FileEntity } from 'src/engine/core-modules/file/entities/file.entity';
import { FileUrlService } from 'src/engine/core-modules/file/file-url/file-url.service';
import { InjectMessageQueue } from 'src/engine/core-modules/message-queue/decorators/message-queue.decorator';
import { MessageQueue } from 'src/engine/core-modules/message-queue/message-queue.constants';
import { MessageQueueService } from 'src/engine/core-modules/message-queue/services/message-queue.service';
import { MetricsService } from 'src/engine/core-modules/metrics/metrics.service';
import { MetricsKeys } from 'src/engine/core-modules/metrics/types/metrics-keys.type';
import { isAgentOriginatedMessage } from 'src/engine/core-modules/recruiter-agent/constants/agent-originated-message.constants';
import { capSimulationDelay } from 'src/engine/core-modules/arx-chat/utils/chat-simulation.util';
import { DELIVER_RESUMED_WHATSAPP_TURN_JOB_NAME } from 'src/engine/core-modules/recruiter-agent/constants/recruiter-agent-job-names.constant';
import { type DeliverResumedWhatsappTurnJobData } from 'src/engine/core-modules/recruiter-agent/types/recruiter-agent-job-data.type';
import { type WorkspaceEntity } from 'src/engine/core-modules/workspace/workspace.entity';
import {
  AgentMessageRole,
  AgentMessageStatus,
} from 'src/engine/metadata-modules/ai/ai-agent-execution/entities/agent-message.entity';
import { mapDBPartsToUIMessageParts } from 'src/engine/metadata-modules/ai/ai-agent-execution/utils/mapDBPartsToUIMessageParts';
import { type BrowsingContextType } from 'src/engine/metadata-modules/ai/ai-agent/types/browsingContext.type';
import { AgentChatThreadEntity } from 'src/engine/metadata-modules/ai/ai-chat/entities/agent-chat-thread.entity';
import { type AgentChatThreadLastStreamError } from 'src/engine/metadata-modules/ai/ai-chat/types/agent-chat-thread-last-stream-error.type';
import { STREAM_AGENT_CHAT_JOB_NAME } from 'src/engine/metadata-modules/ai/ai-chat/jobs/stream-agent-chat-job-name.constant';
import { RESUME_WAITING_AGENT_RUN_JOB_NAME } from 'src/engine/metadata-modules/ai/ai-chat/jobs/resume-waiting-agent-run-job-name.constant';
import { type ResumeWaitingAgentRunJobData } from 'src/engine/metadata-modules/ai/ai-chat/jobs/resume-waiting-agent-run-job.types';
import { type StreamAgentChatJobData } from 'src/engine/metadata-modules/ai/ai-chat/jobs/stream-agent-chat-job.types';
import { AgentChatEventPublisherService } from 'src/engine/metadata-modules/ai/ai-chat/services/agent-chat-event-publisher.service';
import { AgentChatStreamHeartbeatService } from 'src/engine/metadata-modules/ai/ai-chat/services/agent-chat-stream-heartbeat.service';
import { AgentChatService } from 'src/engine/metadata-modules/ai/ai-chat/services/agent-chat.service';
import { scrubCredentialsFromText } from 'src/engine/core-modules/credential-vault/utils/scrub-credentials.util';
import { AiChatFileAttachment } from 'src/engine/metadata-modules/ai/ai-chat/types/ai-chat-file-attachment.type';
import { describeInterruptedTurn } from 'src/engine/metadata-modules/ai/ai-chat/utils/describe-interrupted-turn.util';
import { mapErrorToStreamError } from 'src/engine/metadata-modules/ai/ai-chat/utils/map-error-to-stream-error.util';
import {
  AiException,
  AiExceptionCode,
} from 'src/engine/metadata-modules/ai/ai.exception';
import { InjectWorkspaceScopedRepository } from 'src/engine/twenty-orm/workspace-scoped-repository/inject-workspace-scoped-repository.decorator';
import { WorkspaceScopedRepository } from 'src/engine/twenty-orm/workspace-scoped-repository/workspace-scoped-repository';
// The model is given the newest messages of a thread, not all of them. A
// project thread runs for months and every turn would otherwise pay for the
// whole history; compaction shrinks each message but never drops one.
const MODEL_HISTORY_MESSAGE_LIMIT = 200;
const MAX_TURN_RESUMES = 2;
const FRESH_INTERRUPTION_MS = 10 * 60 * 1000;
// An older message is history: answering it now would surprise the user
const MAX_RESUME_AGE_MS = 2 * 60 * 60 * 1000;

// An orderly shutdown records the interruption and lets go of the thread, so
// nothing but this error says a message was cut off
const isFreshInterruption = (
  error: AgentChatThreadLastStreamError | null | undefined,
): boolean =>
  error?.code === AiExceptionCode.STREAM_INTERRUPTED &&
  Date.now() - new Date(error.failedAt).getTime() < FRESH_INTERRUPTION_MS;

type StreamAgentChatOptions = {
  threadId: string;
  userWorkspaceId: string;
  workspace: WorkspaceEntity;
  text: string;
  browsingContext: BrowsingContextType | null;
  modelId?: string;
  messageId?: string;
  fileAttachments?: AiChatFileAttachment[];
  systemPromptOverride?: string | null;
};

@Injectable()
export class AgentChatStreamingService {
  private readonly logger = new Logger(AgentChatStreamingService.name);

  constructor(
    @InjectWorkspaceScopedRepository(AgentChatThreadEntity)
    private readonly threadRepository: WorkspaceScopedRepository<AgentChatThreadEntity>,
    @InjectWorkspaceScopedRepository(FileEntity)
    private readonly fileRepository: WorkspaceScopedRepository<FileEntity>,
    @InjectMessageQueue(MessageQueue.aiStreamQueue)
    private readonly messageQueueService: MessageQueueService,
    private readonly agentChatService: AgentChatService,
    private readonly eventPublisherService: AgentChatEventPublisherService,
    private readonly fileUrlService: FileUrlService,
    private readonly streamHeartbeatService: AgentChatStreamHeartbeatService,
    private readonly metricsService: MetricsService,
  ) {}

  async reapDeadStream({
    thread,
    workspaceId,
  }: {
    thread: Pick<AgentChatThreadEntity, 'id' | 'activeStreamId'>;
    workspaceId: string;
  }): Promise<AgentChatThreadLastStreamError | null> {
    if (!isDefined(thread.activeStreamId)) {
      return null;
    }

    if (await this.streamHeartbeatService.isAlive(thread.activeStreamId)) {
      return null;
    }

    const interruptedError: AgentChatThreadLastStreamError = {
      code: AiExceptionCode.STREAM_INTERRUPTED,
      message: 'The response was interrupted before it could finish.',
      failedAt: new Date().toISOString(),
    };

    const reap = await this.threadRepository.update(
      workspaceId,
      { id: thread.id, activeStreamId: thread.activeStreamId },
      { activeStreamId: null, lastStreamError: interruptedError },
    );

    if (!reap.affected) {
      return null;
    }

    this.metricsService.incrementCounterBy({
      key: MetricsKeys.AiChatTurnFailed,
      amount: 1,
      attributes: {
        failure_phase: 'interrupted',
        error_code: interruptedError.code,
      },
    });

    await this.eventPublisherService.resetStreamState(thread.id);
    await this.eventPublisherService
      .publish({
        threadId: thread.id,
        workspaceId,
        event: {
          type: 'stream-error',
          code: interruptedError.code,
          message: interruptedError.message,
        },
      })
      .catch(() => {});

    return interruptedError;
  }

  private async tryClaimStream({
    threadId,
    workspaceId,
    streamId,
    where,
  }: {
    threadId: string;
    workspaceId: string;
    streamId: string;
    where: FindOptionsWhere<AgentChatThreadEntity>;
  }): Promise<boolean> {
    await this.streamHeartbeatService.markClaimed(streamId);

    const claim = await this.threadRepository.update(
      workspaceId,
      { id: threadId, activeStreamId: IsNull(), ...where },
      { activeStreamId: streamId, lastStreamError: null },
    );

    if (!claim.affected) {
      await this.streamHeartbeatService.clear(streamId);

      return false;
    }

    return true;
  }

  async streamAgentChat({
    threadId,
    userWorkspaceId,
    workspace,
    text: rawText,
    browsingContext,
    modelId,
    messageId,
    fileAttachments,
    systemPromptOverride,
  }: StreamAgentChatOptions): Promise<
    | {
        queued: false;
        streamId: string;
        messageId: string;
        turnId: string | null;
      }
    | { queued: true; messageId: string }
  > {
    const { text } = scrubCredentialsFromText(rawText);

    const thread = await this.threadRepository.findOne(workspace.id, {
      where: {
        id: threadId,
        userWorkspaceId,
      },
    });

    if (!thread) {
      throw new AiException(
        'Thread not found',
        AiExceptionCode.THREAD_NOT_FOUND,
      );
    }

    await this.rememberBrowsingContext({
      thread,
      workspaceId: workspace.id,
      browsingContext,
    });

    // A crashed worker leaves its stream claimed. Every channel sends through
    // here, so WhatsApp recovers the way the web chat does.
    const reaped = await this.reapDeadStream({
      thread,
      workspaceId: workspace.id,
    });

    // The new message must not push out the one a restart cut off
    if (
      reaped !== null ||
      (!isDefined(thread.activeStreamId) &&
        isFreshInterruption(thread.lastStreamError))
    ) {
      await this.recoverInterruptedTurn({
        threadId,
        userWorkspaceId,
        workspaceId: workspace.id,
        hasTitle: !!thread.title,
        deadStreamId: thread.activeStreamId ?? thread.lastStreamError?.streamId,
      });
    }

    const hasQueuedBacklog = await this.agentChatService.hasQueuedMessages({
      threadId,
      workspaceId: workspace.id,
    });

    const streamId = generateId();

    const claimed =
      !hasQueuedBacklog &&
      (await this.tryClaimStream({
        threadId,
        workspaceId: workspace.id,
        streamId,
        where: { pendingToolCallId: IsNull() },
      }));

    if (!claimed) {
      const queuedMessage = await this.agentChatService.queueMessage({
        threadId,
        text,
        id: messageId,
        fileAttachments,
        workspaceId: workspace.id,
        userWorkspaceId,
      });

      if (hasQueuedBacklog) {
        await this.flushNextQueuedMessage(
          threadId,
          userWorkspaceId,
          workspace.id,
          !!thread.title,
        );
      }

      return { queued: true, messageId: queuedMessage.id };
    }

    try {
      const fileParts = await this.buildFilePartsFromAttachments(
        fileAttachments,
        workspace.id,
      );

      const userMessageParts: ExtendedUIMessagePart[] = [
        { type: 'text' as const, text },
        ...fileParts,
      ];

      const savedUserMessage = await this.agentChatService.addMessage({
        threadId,
        id: messageId,
        uiMessage: {
          role: AgentMessageRole.USER,
          parts: userMessageParts,
        },
        workspaceId: workspace.id,
      });

      await this.agentChatService.notifyThreadActivityUpdated({
        threadId,
        userWorkspaceId,
        workspaceId: workspace.id,
      });

      const previousMessages = await this.loadMessagesFromDB(
        threadId,
        userWorkspaceId,
        workspace.id,
      );

      await this.messageQueueService.add<StreamAgentChatJobData>(
        STREAM_AGENT_CHAT_JOB_NAME,
        {
          threadId: thread.id,
          streamId,
          userWorkspaceId,
          workspaceId: workspace.id,
          messages: previousMessages,
          browsingContext,
          modelId,
          lastUserMessageText: text,
          lastUserMessageParts: userMessageParts,
          hasTitle: !!thread.title,
          conversationSizeTokens: thread.conversationSize,
          existingTurnId: savedUserMessage.turnId ?? undefined,
          systemPromptOverride: systemPromptOverride ?? null,
        },
      );

      return {
        queued: false,
        streamId,
        messageId: savedUserMessage.id,
        turnId: savedUserMessage.turnId,
      };
    } catch (error) {
      await this.releaseStreamClaim(threadId, workspace.id, streamId);
      const streamError = mapErrorToStreamError(error);

      this.metricsService.incrementCounterBy({
        key: MetricsKeys.AiChatTurnFailed,
        amount: 1,
        attributes: {
          model: modelId ?? 'unknown',
          failure_phase: 'enqueue',
          error_code: streamError.code,
        },
      });
      throw error;
    }
  }

  // The one way out of a turn that died with its worker: run its message again,
  // or, when that was tried enough, start the message queued behind it
  async recoverInterruptedTurn({
    threadId,
    userWorkspaceId,
    workspaceId,
    hasTitle,
    deadStreamId,
  }: {
    threadId: string;
    userWorkspaceId: string;
    workspaceId: string;
    hasTitle: boolean;
    deadStreamId?: string;
  }): Promise<'resumed' | 'next'> {
    const lastUserMessage =
      await this.agentChatService.findLatestSentUserMessage({
        threadId,
        workspaceId,
      });
    if (
      isDefined(lastUserMessage) &&
      isDefined(lastUserMessage.turnId) &&
      Date.now() - lastUserMessage.createdAt.getTime() < MAX_RESUME_AGE_MS &&
      (await this.streamHeartbeatService.resumesOf(lastUserMessage.turnId)) <
        MAX_TURN_RESUMES
    ) {
      try {
        const { streamId, messageId } = await this.retryLastFailedTurn({
          threadId,
          userWorkspaceId,
          workspace: { id: workspaceId },
          afterRestart: true,
        });

        await this.streamHeartbeatService.countResume(lastUserMessage.turnId);

        if (isDefined(deadStreamId)) {
          await this.streamHeartbeatService.markResumed(deadStreamId, streamId);
        }

        await this.deliverToWhatsappWhenDone({
          threadId,
          userWorkspaceId,
          workspaceId,
          jobId: `deliver-resumed-${streamId}`,
        });
        this.logger.warn(
          `Thread ${threadId}: a restart cut off message ${messageId}; running it again`,
        );

        return 'resumed';
      } catch (error) {
        this.logger.warn(
          `Thread ${threadId}: could not run the interrupted message again: ${error instanceof Error ? error.message : String(error)}`,
        );
      }
    }

    await this.flushNextQueuedMessage(
      threadId,
      userWorkspaceId,
      workspaceId,
      hasTitle,
    );

    return 'next';
  }

  // The stream that answers now, when a restart replaced the one asked about
  async followResumedStream(streamId: string): Promise<string> {
    return (await this.streamHeartbeatService.resumedAs(streamId)) ?? streamId;
  }

  async claimDelivery(messageId: string): Promise<boolean> {
    return this.streamHeartbeatService.claimDelivery(messageId);
  }

  private async deliverToWhatsappWhenDone({
    threadId,
    userWorkspaceId,
    workspaceId,
    jobId,
  }: {
    threadId: string;
    userWorkspaceId: string;
    workspaceId: string;
    jobId: string;
  }): Promise<void> {
    const thread = await this.threadRepository.findOne(workspaceId, {
      where: { id: threadId },
      select: ['id', 'lastBrowsingContext'],
    });

    if (thread?.lastBrowsingContext?.type !== 'whatsapp') {
      return;
    }

    await this.messageQueueService.add<DeliverResumedWhatsappTurnJobData>(
      DELIVER_RESUMED_WHATSAPP_TURN_JOB_NAME,
      {
        workspaceId,
        userWorkspaceId,
        threadId,
        since: new Date().toISOString(),
        simulation: thread.lastBrowsingContext.simulation === true,
        phone: thread.lastBrowsingContext.phone ?? null,
      },
      { id: jobId },
    );
  }

  async retryLastFailedTurn({
    threadId,
    userWorkspaceId,
    workspace,
    modelId,
    afterRestart = false,
  }: {
    threadId: string;
    userWorkspaceId: string;
    workspace: Pick<WorkspaceEntity, 'id'>;
    modelId?: string;
    afterRestart?: boolean;
  }): Promise<{ streamId: string; messageId: string; turnId: string }> {
    const thread = await this.threadRepository.findOne(workspace.id, {
      where: { id: threadId, userWorkspaceId },
    });

    if (!thread) {
      throw new AiException(
        'Thread not found',
        AiExceptionCode.THREAD_NOT_FOUND,
      );
    }

    if (
      !isDefined(thread.lastStreamError) ||
      isDefined(thread.activeStreamId)
    ) {
      throw new AiException(
        'There is no failed turn to retry on this thread',
        AiExceptionCode.NO_FAILED_TURN_TO_RETRY,
      );
    }

    const streamId = generateId();

    const claimed = await this.tryClaimStream({
      threadId,
      workspaceId: workspace.id,
      streamId,
      where: { lastStreamError: Not(IsNull()) },
    });

    if (!claimed) {
      throw new AiException(
        'There is no failed turn to retry on this thread',
        AiExceptionCode.NO_FAILED_TURN_TO_RETRY,
      );
    }

    try {
      const lastUserMessage =
        await this.agentChatService.findLatestSentUserMessage({
          threadId,
          workspaceId: workspace.id,
        });

      if (!isDefined(lastUserMessage) || !isDefined(lastUserMessage.turnId)) {
        throw new AiException(
          'There is no failed turn to retry on this thread',
          AiExceptionCode.NO_FAILED_TURN_TO_RETRY,
        );
      }

      // Read before the unfinished answer is deleted: it names what was done
      const interruptedNote = afterRestart
        ? await this.describeUnfinishedAnswer(
            threadId,
            userWorkspaceId,
            workspace.id,
            lastUserMessage.id,
          )
        : undefined;

      await this.agentChatService.deleteAssistantMessagesForTurn({
        turnId: lastUserMessage.turnId,
        workspaceId: workspace.id,
      });

      const messages = await this.loadMessagesFromDB(
        threadId,
        userWorkspaceId,
        workspace.id,
      );

      const retriedMessage = messages[messages.length - 1];

      if (!retriedMessage || retriedMessage.id !== lastUserMessage.id) {
        throw new AiException(
          'There is no failed turn to retry on this thread',
          AiExceptionCode.NO_FAILED_TURN_TO_RETRY,
        );
      }

      const textPart = retriedMessage.parts.find(
        (part) => part.type === 'text',
      );

      await this.messageQueueService.add<StreamAgentChatJobData>(
        STREAM_AGENT_CHAT_JOB_NAME,
        {
          threadId,
          streamId,
          userWorkspaceId,
          workspaceId: workspace.id,
          messages: isDefined(interruptedNote)
            ? [
                ...messages.slice(0, -1),
                {
                  ...retriedMessage,
                  parts: [
                    ...retriedMessage.parts,
                    { type: 'text' as const, text: interruptedNote },
                  ],
                },
              ]
            : messages,
          browsingContext: thread.lastBrowsingContext ?? null,
          modelId,
          lastUserMessageText: textPart?.text ?? '',
          lastUserMessageParts: retriedMessage.parts,
          hasTitle: !!thread.title,
          conversationSizeTokens: thread.conversationSize,
          existingTurnId: lastUserMessage.turnId,
        },
      );

      return {
        streamId,
        messageId: lastUserMessage.id,
        turnId: lastUserMessage.turnId,
      };
    } catch (error) {
      await this.releaseStreamClaim(threadId, workspace.id, streamId, {
        lastStreamError: thread.lastStreamError,
      });
      const streamError = mapErrorToStreamError(error);

      this.metricsService.incrementCounterBy({
        key: MetricsKeys.AiChatTurnFailed,
        amount: 1,
        attributes: {
          model: modelId ?? 'unknown',
          failure_phase: 'enqueue',
          error_code: streamError.code,
        },
      });
      throw error;
    }
  }

  async answerToolCallAndResumeStream({
    threadId,
    toolCallId,
    response,
    userWorkspaceId,
    workspace,
    modelId,
  }: {
    threadId: string;
    toolCallId: string;
    response: Record<string, unknown>;
    userWorkspaceId: string;
    workspace: WorkspaceEntity;
    modelId?: string;
  }): Promise<{ streamId: string; turnId: string | null }> {
    const streamId = generateId();

    await this.streamHeartbeatService.markClaimed(streamId);

    let resolved: {
      turnId: string | null;
      rollback: { partId: string; previousOutput: Record<string, unknown> };
    };

    try {
      resolved = await this.agentChatService.answerToolCall({
        threadId,
        toolCallId,
        response,
        streamId,
        workspaceId: workspace.id,
      });
    } catch (error) {
      await this.streamHeartbeatService.clear(streamId);
      throw error;
    }

    try {
      await this.enqueueResumeStream({
        threadId,
        userWorkspaceId,
        workspace,
        turnId: resolved.turnId,
        streamId,
        modelId,
      });
    } catch (error) {
      await this.agentChatService.restorePendingToolCall({
        threadId,
        toolCallId,
        streamId,
        workspaceId: workspace.id,
        rollback: resolved.rollback,
      });
      await this.streamHeartbeatService.clear(streamId);
      throw error;
    }

    await this.eventPublisherService
      .publish({
        threadId,
        workspaceId: workspace.id,
        event: { type: 'question-answered' },
      })
      .catch(() => {});

    return { streamId, turnId: resolved.turnId };
  }

  // A TIME wait resumes itself. The delayed job re-enters here, so the turn
  // restarts exactly as an answered call would
  async resumeWaitingRun({
    threadId,
    userWorkspaceId,
    workspace,
    turnId,
    streamId,
    modelId,
  }: {
    threadId: string;
    userWorkspaceId: string;
    workspace: WorkspaceEntity;
    turnId: string | null;
    streamId: string;
    modelId?: string;
  }): Promise<void> {
    await this.enqueueResumeStream({
      threadId,
      userWorkspaceId,
      workspace,
      turnId,
      streamId,
      modelId,
    });

    await this.eventPublisherService
      .publish({
        threadId,
        workspaceId: workspace.id,
        event: { type: 'question-answered' },
      })
      .catch(() => {});
  }

  // Schedules the resume of a wait_for_duration call. The delay is what makes
  // the wait durable: nothing polls, the job simply becomes runnable at resumeAt
  async scheduleWaitResume({
    threadId,
    userWorkspaceId,
    workspace,
    toolCallId,
    resumeAt,
    modelId,
  }: {
    threadId: string;
    userWorkspaceId: string;
    workspace: WorkspaceEntity;
    toolCallId: string;
    resumeAt: string;
    modelId?: string;
  }): Promise<void> {
    const delay = capSimulationDelay(
      Math.max(0, new Date(resumeAt).getTime() - Date.now()),
    );

    // A WhatsApp turn has no client holding the stream open, so the resume job
    // has to deliver the reply itself
    const thread = await this.threadRepository.findOne(workspace.id, {
      where: { id: threadId },
      select: ['id', 'lastBrowsingContext'],
    });
    const whatsappContext =
      thread?.lastBrowsingContext?.type === 'whatsapp'
        ? thread.lastBrowsingContext
        : null;

    await this.messageQueueService.add<ResumeWaitingAgentRunJobData>(
      RESUME_WAITING_AGENT_RUN_JOB_NAME,
      {
        threadId,
        workspaceId: workspace.id,
        userWorkspaceId,
        toolCallId,
        resumeAt,
        modelId,
        deliverToWhatsapp: Boolean(whatsappContext),
        simulation: whatsappContext?.simulation === true,
        phone: whatsappContext?.phone ?? null,
      },
      { id: `resume-wait-${toolCallId}`, delay },
    );
  }

  private async enqueueResumeStream({
    threadId,
    userWorkspaceId,
    workspace,
    turnId,
    streamId,
    modelId,
  }: {
    threadId: string;
    userWorkspaceId: string;
    workspace: WorkspaceEntity;
    turnId: string | null;
    streamId: string;
    modelId?: string;
  }): Promise<void> {
    const thread = await this.threadRepository.findOneOrFail(workspace.id, {
      where: { id: threadId },
    });

    const messages = await this.loadMessagesFromDB(
      threadId,
      userWorkspaceId,
      workspace.id,
    );

    await this.messageQueueService.add<StreamAgentChatJobData>(
      STREAM_AGENT_CHAT_JOB_NAME,
      {
        threadId,
        streamId,
        userWorkspaceId,
        workspaceId: workspace.id,
        messages,
        browsingContext: thread.lastBrowsingContext ?? null,
        modelId,
        lastUserMessageText: '',
        lastUserMessageParts: [],
        hasTitle: !!thread.title,
        conversationSizeTokens: thread.conversationSize,
        existingTurnId: turnId ?? undefined,
        isResume: true,
      },
    );
  }

  async flushNextQueuedMessage(
    threadId: string,
    userWorkspaceId: string,
    workspaceId: string,
    hasTitle: boolean,
  ): Promise<void> {
    const threadStatus = await this.threadRepository.findOne(workspaceId, {
      where: { id: threadId },
      select: ['id', 'deletedAt', 'pendingToolCallId'],
    });

    if (!threadStatus || threadStatus.deletedAt) {
      return;
    }

    if (isDefined(threadStatus.pendingToolCallId)) {
      return;
    }

    const queuedMessages = await this.agentChatService.getQueuedMessages({
      threadId,
      workspaceId,
    });

    const nextQueued = queuedMessages[0];

    if (!nextQueued) {
      return;
    }

    const textPart = nextQueued.parts?.find((part) => part.type === 'text');
    const messageText = textPart?.textContent ?? '';
    const fileParts = (nextQueued.parts ?? [])
      .filter((part) => part.type === 'file')
      .map(
        (part): ExtendedFileUIPart => ({
          type: 'file',
          mediaType: part.file?.mimeType ?? 'application/octet-stream',
          filename: part.fileFilename ?? '',
          url: '',
          fileId: part.fileId ?? '',
        }),
      );

    if (messageText === '' && fileParts.length === 0) {
      await this.agentChatService.deleteQueuedMessage({
        messageId: nextQueued.id,
        workspaceId,
      });

      return;
    }

    const streamId = generateId();

    const claimed = await this.tryClaimStream({
      threadId,
      workspaceId,
      streamId,
      where: { pendingToolCallId: IsNull() },
    });

    if (!claimed) {
      return;
    }

    try {
      const turnId = await this.agentChatService.promoteQueuedMessage({
        messageId: nextQueued.id,
        threadId,
        workspaceId,
      });

      if (turnId === null) {
        await this.releaseStreamClaim(threadId, workspaceId, streamId);

        return;
      }

      await this.eventPublisherService.publish({
        threadId,
        workspaceId,
        event: { type: 'queue-updated' },
      });

      await this.eventPublisherService.publish({
        threadId,
        workspaceId,
        event: { type: 'message-persisted', messageId: nextQueued.id },
      });

      const [uiMessages, thread] = await Promise.all([
        this.loadMessagesFromDB(threadId, userWorkspaceId, workspaceId),
        this.threadRepository.findOneOrFail(workspaceId, {
          where: { id: threadId },
        }),
      ]);

      const lastUserMessageParts: ExtendedUIMessagePart[] = [
        ...(messageText !== ''
          ? [{ type: 'text' as const, text: messageText }]
          : []),
        ...fileParts,
      ];

      await this.messageQueueService.add<StreamAgentChatJobData>(
        STREAM_AGENT_CHAT_JOB_NAME,
        {
          threadId,
          streamId,
          userWorkspaceId,
          workspaceId,
          messages: uiMessages,
          browsingContext: thread.lastBrowsingContext ?? null,
          lastUserMessageText: messageText,
          lastUserMessageParts,
          hasTitle,
          conversationSizeTokens: thread.conversationSize,
          existingTurnId: turnId,
        },
      );

      // A queued message the agent wrote itself (candidate news, a scheduled
      // task) has no caller waiting to deliver the reply: the turn that queued
      // it returned as soon as it saw `queued`. The drain delivers it instead.
      // A WhatsApp-originated queued message has the same problem: the lane
      // returned as soon as it saw `queued`, so the drain must deliver too.
      const whatsappContext =
        thread.lastBrowsingContext?.type === 'whatsapp'
          ? thread.lastBrowsingContext
          : null;

      if (isAgentOriginatedMessage(messageText) || whatsappContext) {
        await this.messageQueueService
          .add<DeliverResumedWhatsappTurnJobData>(
            DELIVER_RESUMED_WHATSAPP_TURN_JOB_NAME,
            {
              workspaceId,
              userWorkspaceId,
              threadId,
              since: new Date().toISOString(),
              simulation: whatsappContext?.simulation === true,
              phone: whatsappContext?.phone ?? null,
            },
            { id: `deliver-queued-${nextQueued.id}` },
          )
          .catch((error: unknown) =>
            this.logger.error(
              `Could not enqueue WhatsApp delivery for queued message ${nextQueued.id}: ${error instanceof Error ? error.message : String(error)}`,
            ),
          );
      }
    } catch (error) {
      await this.releaseStreamClaim(threadId, workspaceId, streamId);
      const streamError = mapErrorToStreamError(error);

      this.metricsService.incrementCounterBy({
        key: MetricsKeys.AiChatTurnFailed,
        amount: 1,
        attributes: {
          model: 'unknown',
          failure_phase: 'enqueue',
          error_code: streamError.code,
        },
      });
      throw error;
    }
  }

  // The client sends a browsing context only with a new message, so the thread
  // keeps it for the turns that resume without one. A message sent with no
  // context clears it: the user has left the page it described.
  private async rememberBrowsingContext({
    thread,
    workspaceId,
    browsingContext,
  }: {
    thread: Pick<AgentChatThreadEntity, 'id' | 'lastBrowsingContext'>;
    workspaceId: string;
    browsingContext: BrowsingContextType | null;
  }): Promise<void> {
    const next = browsingContext ?? null;

    if (
      JSON.stringify(thread.lastBrowsingContext ?? null) ===
      JSON.stringify(next)
    ) {
      return;
    }

    await this.threadRepository.update(
      workspaceId,
      { id: thread.id },
      { lastBrowsingContext: next },
    );
  }

  private async releaseStreamClaim(
    threadId: string,
    workspaceId: string,
    streamId: string,
    restore?: { lastStreamError: AgentChatThreadLastStreamError | null },
  ): Promise<void> {
    await this.threadRepository
      .update(
        workspaceId,
        { id: threadId, activeStreamId: streamId },
        { activeStreamId: null, ...restore },
      )
      .catch((error) => {
        this.logger.error(
          `Failed to release stream claim for thread ${threadId}: ${error instanceof Error ? error.message : String(error)}`,
        );
      });
    await this.streamHeartbeatService.clear(streamId);
  }

  private async describeUnfinishedAnswer(
    threadId: string,
    userWorkspaceId: string,
    workspaceId: string,
    userMessageId: string,
  ): Promise<string> {
    const messages = await this.loadMessagesFromDB(
      threadId,
      userWorkspaceId,
      workspaceId,
    );
    const answered = messages.findIndex(({ id }) => id === userMessageId);
    const waiting = await this.agentChatService.getQueuedMessages({
      threadId,
      workspaceId,
    });

    return describeInterruptedTurn(
      messages
        .slice(answered + 1)
        .filter(({ role }) => role === 'assistant')
        .flatMap(({ parts }) => parts),
      waiting.flatMap(({ parts }) =>
        (parts ?? []).flatMap(({ textContent }) => textContent ?? []),
      ),
    );
  }

  private async loadMessagesFromDB(
    threadId: string,
    userWorkspaceId: string,
    workspaceId: string,
  ) {
    const allMessages = await this.agentChatService.getMessagesForThread({
      threadId,
      userWorkspaceId,
      workspaceId,
      limit: MODEL_HISTORY_MESSAGE_LIMIT,
    });

    const filteredMessages = allMessages.filter(
      (message) => message.status !== AgentMessageStatus.QUEUED,
    );

    return Promise.all(
      filteredMessages.map(async (message) => ({
        id: message.id,
        role: message.role as 'user' | 'assistant' | 'system',
        parts: await Promise.all(
          mapDBPartsToUIMessageParts(message.parts ?? []).map(async (part) => {
            if (isExtendedFileUIPart(part as Record<string, unknown>)) {
              const filePart = part as ExtendedFileUIPart;

              return {
                ...filePart,
                url: await this.fileUrlService.signFileByIdUrl({
                  fileId: filePart.fileId,
                  workspaceId,
                  fileFolder: FileFolder.AgentChat,
                }),
              } as ExtendedFileUIPart;
            }

            return part;
          }),
        ),
        metadata: { createdAt: message.createdAt.toISOString() },
      })),
    );
  }

  private async buildFilePartsFromAttachments(
    fileAttachments: AiChatFileAttachment[] | undefined,
    workspaceId: string,
  ): Promise<ExtendedUIMessagePart[]> {
    if (!fileAttachments || fileAttachments.length === 0) {
      return [];
    }

    const fileIds = fileAttachments.map((attachment) => attachment.id);

    const validFiles = await this.fileRepository.find(workspaceId, {
      where: {
        id: In(fileIds),
        path: Like(`${FileFolder.AgentChat}/%`),
      },
    });

    const validFileIds = new Set(validFiles.map((file) => file.id));

    return fileAttachments
      .filter((attachment) => validFileIds.has(attachment.id))
      .map((attachment): ExtendedFileUIPart => {
        const file = validFiles.find(
          (validFile) => validFile.id === attachment.id,
        );

        return {
          type: 'file' as const,
          mediaType: file?.mimeType ?? 'application/octet-stream',
          filename: attachment.filename,
          url: '',
          fileId: attachment.id,
        };
      });
  }
}
