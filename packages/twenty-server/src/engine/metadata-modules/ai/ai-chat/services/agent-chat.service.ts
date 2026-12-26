import { Injectable, Logger } from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';

import {
  ExtendedUIMessage,
  WAIT_FOR_DURATION_TOOL_NAME,
} from 'twenty-shared/ai';
import { isDefined } from 'twenty-shared/utils';
import { In, IsNull, Not } from 'typeorm';
import type { QueryDeepPartialEntity } from 'typeorm/query-builder/QueryPartialEntity';

import type { UIDataTypes, UIMessagePart, UITools } from 'ai';

import { CodeInterpreterService } from 'src/engine/core-modules/code-interpreter/code-interpreter.service';
import { scrubCredentialsFromText } from 'src/engine/core-modules/credential-vault/utils/scrub-credentials.util';
import { FileEntity } from 'src/engine/core-modules/file/entities/file.entity';
import { RedisClientService } from 'src/engine/core-modules/redis-client/redis-client.service';
import { type ToolContext } from 'src/engine/core-modules/tool-provider/types/tool-context.type';
import { ToolRegistryService } from 'src/engine/core-modules/tool-provider/services/tool-registry.service';
import { AgentActorContextService } from 'src/engine/metadata-modules/ai/ai-agent-execution/services/agent-actor-context.service';
import { findAwaitingPausingTool } from 'src/engine/metadata-modules/ai/ai-agent-execution/pausing-tools/utils/find-awaiting-pausing-tool.util';
import { isAwaitingPausingToolOutput } from 'src/engine/metadata-modules/ai/ai-agent-execution/pausing-tools/utils/is-awaiting-pausing-tool-output.util';
import { AgentMessagePartEntity } from 'src/engine/metadata-modules/ai/ai-agent-execution/entities/agent-message-part.entity';
import {
  AgentMessageEntity,
  AgentMessageRole,
  AgentMessageStatus,
} from 'src/engine/metadata-modules/ai/ai-agent-execution/entities/agent-message.entity';
import { AgentTurnEntity } from 'src/engine/metadata-modules/ai/ai-agent-execution/entities/agent-turn.entity';
import { finalizeDanglingToolParts } from 'src/engine/metadata-modules/ai/ai-agent-execution/utils/finalize-dangling-tool-parts.util';
import { mapUIMessagePartsToDBParts } from 'src/engine/metadata-modules/ai/ai-agent-execution/utils/mapUIMessagePartsToDBParts';
import { AgentChatThreadEntity } from 'src/engine/metadata-modules/ai/ai-chat/entities/agent-chat-thread.entity';
import {
  AiException,
  AiExceptionCode,
} from 'src/engine/metadata-modules/ai/ai.exception';
import { WorkspaceEventBroadcaster } from 'src/engine/subscriptions/workspace-event-broadcaster/workspace-event-broadcaster.service';
import { InjectWorkspaceScopedRepository } from 'src/engine/twenty-orm/workspace-scoped-repository/inject-workspace-scoped-repository.decorator';
import { WorkspaceScopedRepository } from 'src/engine/twenty-orm/workspace-scoped-repository/workspace-scoped-repository';
import { toDisplayCredits } from 'src/engine/core-modules/usage/utils/to-display-credits.util';
import { AiChatFileAttachment } from 'src/engine/metadata-modules/ai/ai-chat/types/ai-chat-file-attachment.type';
import { AgentTitleGenerationService } from './agent-title-generation.service';
import { AgentChatThreadDTO } from '../dtos/agent-chat-thread.dto';
import { getCancelChannel } from '../utils/get-cancel-channel.util';

const serializeThreadForBroadcast = (
  thread: AgentChatThreadEntity,
  lastMessageAt: Date | null,
) => ({
  id: thread.id,
  title: thread.title,
  totalInputTokens: thread.totalInputTokens,
  totalOutputTokens: thread.totalOutputTokens,
  totalCacheReadTokens: thread.totalCacheReadTokens,
  totalCacheCreationTokens: thread.totalCacheCreationTokens,
  contextWindowTokens: thread.contextWindowTokens,
  conversationSize: thread.conversationSize,
  totalInputCredits: toDisplayCredits(thread.totalInputCredits),
  totalOutputCredits: toDisplayCredits(thread.totalOutputCredits),
  deletedAt: thread.deletedAt,
  projectId: thread.projectId ?? null,
  lastMessageAt,
  createdAt: thread.createdAt,
  updatedAt: thread.updatedAt,
});

@Injectable()
export class AgentChatService {
  private readonly logger = new Logger(AgentChatService.name);

  constructor(
    @InjectWorkspaceScopedRepository(AgentChatThreadEntity)
    private readonly threadRepository: WorkspaceScopedRepository<AgentChatThreadEntity>,
    @InjectWorkspaceScopedRepository(AgentTurnEntity)
    private readonly turnRepository: WorkspaceScopedRepository<AgentTurnEntity>,
    @InjectWorkspaceScopedRepository(AgentMessageEntity)
    private readonly messageRepository: WorkspaceScopedRepository<AgentMessageEntity>,
    @InjectWorkspaceScopedRepository(AgentMessagePartEntity)
    private readonly messagePartRepository: WorkspaceScopedRepository<AgentMessagePartEntity>,
    @InjectWorkspaceScopedRepository(FileEntity)
    private readonly fileRepository: WorkspaceScopedRepository<FileEntity>,
    private readonly titleGenerationService: AgentTitleGenerationService,
    private readonly workspaceEventBroadcaster: WorkspaceEventBroadcaster,
    private readonly codeInterpreterService: CodeInterpreterService,
    private readonly agentActorContextService: AgentActorContextService,
    private readonly moduleRef: ModuleRef,
    private readonly redisClientService: RedisClientService,
  ) {}

  // Resolved lazily: ToolRegistryService injects TOOL_PROVIDERS, and a tool
  // provider (the recruiter agent) reaches back here through WhatsappAgentService.
  // Injecting the registry eagerly closes that cycle and deadlocks Nest's DI at
  // bootstrap. The registry is only needed on the answer-a-pending-question path.
  private get toolRegistryService(): ToolRegistryService {
    return this.moduleRef.get<ToolRegistryService>(ToolRegistryService, {
      strict: false,
    });
  }

  async createThread({
    userWorkspaceId,
    workspaceId,
    projectId,
    title,
    clientContactId,
    lane,
  }: {
    userWorkspaceId: string;
    workspaceId: string;
    projectId?: string | null;
    title?: string | null;
    clientContactId?: string | null;
    lane?: 'recruiter' | 'client' | null;
  }) {
    const savedThread = await this.threadRepository.save(workspaceId, {
      userWorkspaceId,
      ...(isDefined(projectId) ? { projectId } : {}),
      ...(isDefined(title) ? { title } : {}),
      ...(isDefined(clientContactId) ? { clientContactId } : {}),
      ...(isDefined(lane) ? { lane } : {}),
    });

    await this.workspaceEventBroadcaster.broadcast({
      workspaceId,
      events: [
        {
          type: 'created',
          entityName: 'agentChatThread',
          recordId: savedThread.id,
          recipientUserWorkspaceIds: [userWorkspaceId],
          properties: {
            after: serializeThreadForBroadcast(savedThread, null),
          },
        },
      ],
    });

    return savedThread;
  }

  // One live thread per recruiter and project, shared by WhatsApp and the web
  // app. projectId is written only here, at creation.
  async getOrCreateProjectThread({
    userWorkspaceId,
    workspaceId,
    projectId,
    title,
    clientContactId,
    lane,
  }: {
    userWorkspaceId: string;
    workspaceId: string;
    projectId: string;
    title?: string | null;
    clientContactId?: string | null;
    lane?: 'recruiter' | 'client' | null;
  }): Promise<AgentChatThreadEntity> {
    const existing = await this.threadRepository.findOne(workspaceId, {
      where: {
        userWorkspaceId,
        projectId,
        deletedAt: IsNull(),
        ...(isDefined(clientContactId) ? { clientContactId } : {}),
        ...(isDefined(lane) ? { lane } : {}),
      },
      order: { createdAt: 'DESC' },
    });

    if (isDefined(existing)) {
      return existing;
    }

    return this.createThread({
      userWorkspaceId,
      workspaceId,
      projectId,
      title,
      clientContactId,
      lane,
    });
  }

  async getThreadById({
    threadId,
    userWorkspaceId,
    workspaceId,
  }: {
    threadId: string;
    userWorkspaceId: string;
    workspaceId: string;
  }) {
    const thread = await this.threadRepository.findOne(workspaceId, {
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

    return thread;
  }

  async getThreadsForUser({
    userWorkspaceId,
    workspaceId,
  }: {
    userWorkspaceId: string;
    workspaceId: string;
  }): Promise<(AgentChatThreadEntity & { lastMessageAt: Date | null })[]> {
    // Query builder uses the scoped wrapper's escape hatch; we add the
    // workspaceId predicate manually below.
    const rankedThreads = await this.threadRepository
      .createQueryBuilder('thread')
      .select('thread.id', 'id')
      .addSelect('MAX(message.createdAt)', 'last_message_at')
      .leftJoin('thread.messages', 'message')
      .where(
        'thread.userWorkspaceId = :userWorkspaceId AND thread.workspaceId = :workspaceId',
        {
          userWorkspaceId,
          workspaceId,
        },
      )
      .groupBy('thread.id')
      .orderBy('last_message_at', 'DESC', 'NULLS LAST')
      .addOrderBy('thread.updatedAt', 'DESC')
      .getRawMany<{ id: string; last_message_at: Date | null }>();

    if (rankedThreads.length === 0) {
      return [];
    }

    const rankedThreadIds = rankedThreads.map(
      (rankedThread) => rankedThread.id,
    );

    const threads = await this.threadRepository.find(workspaceId, {
      where: { id: In(rankedThreadIds), userWorkspaceId },
    });

    const threadById = new Map(threads.map((thread) => [thread.id, thread]));

    return rankedThreads.flatMap((rankedThread) => {
      const thread = threadById.get(rankedThread.id);

      return thread
        ? [{ ...thread, lastMessageAt: rankedThread.last_message_at ?? null }]
        : [];
    });
  }

  async getLastMessageAtForThread({
    threadId,
    workspaceId,
  }: {
    threadId: string;
    workspaceId: string;
  }): Promise<Date | null> {
    const result = await this.messageRepository
      .createQueryBuilder('message')
      .select('MAX(message.createdAt)', 'last_message_at')
      .where(
        'message.threadId = :threadId AND message.workspaceId = :workspaceId',
        {
          threadId,
          workspaceId,
        },
      )
      .getRawOne<{ last_message_at: Date | null }>();

    return result?.last_message_at ?? null;
  }

  async addMessage({
    threadId,
    uiMessage,
    agentId,
    turnId,
    id,
    workspaceId,
  }: {
    threadId: string;
    uiMessage: Omit<ExtendedUIMessage, 'id'>;
    uiMessageParts?: UIMessagePart<UIDataTypes, UITools>[];
    agentId?: string;
    turnId?: string;
    id?: string;
    workspaceId: string;
  }) {
    let actualTurnId = turnId;

    if (!actualTurnId) {
      const turnInsertResult = await this.turnRepository.insert(workspaceId, {
        threadId,
        agentId: agentId ?? null,
      });

      actualTurnId = turnInsertResult.identifiers[0].id as string;
    }

    const messageValues = {
      ...(id ? { id } : {}),
      threadId,
      turnId: actualTurnId,
      role: uiMessage.role as AgentMessageRole,
      agentId: agentId ?? null,
      processedAt: new Date(),
    };

    const insertResult = await this.messageRepository.insert(
      workspaceId,
      messageValues,
    );

    const savedMessageId = (id ?? insertResult.identifiers[0].id) as string;

    if (uiMessage.parts && uiMessage.parts.length > 0) {
      const dbParts = mapUIMessagePartsToDBParts(
        finalizeDanglingToolParts(uiMessage.parts),
        savedMessageId,
        workspaceId,
      );

      if (dbParts.length > 0) {
        await this.messagePartRepository.insert(
          workspaceId,
          dbParts as QueryDeepPartialEntity<AgentMessagePartEntity>[],
        );
      }
    }

    return {
      id: savedMessageId,
      threadId,
      turnId: actualTurnId,
      role: uiMessage.role as AgentMessageRole,
      agentId: agentId ?? null,
      processedAt: new Date(),
      workspaceId,
    } as AgentMessageEntity;
  }

  async upsertAssistantMessage({
    id,
    threadId,
    turnId,
    parts,
    workspaceId,
    isCheckpoint = false,
  }: {
    id: string;
    threadId: string;
    turnId: string;
    parts: ExtendedUIMessage['parts'];
    workspaceId: string;
    isCheckpoint?: boolean;
  }): Promise<void> {
    await this.messageRepository.upsert(
      workspaceId,
      {
        id,
        threadId,
        turnId,
        role: AgentMessageRole.ASSISTANT,
        processedAt: new Date(),
      },
      ['id'],
    );

    await this.messagePartRepository.delete(workspaceId, { messageId: id });

    const dbParts = mapUIMessagePartsToDBParts(
      finalizeDanglingToolParts(parts, { keepInFlight: isCheckpoint }),
      id,
      workspaceId,
    );

    if (dbParts.length > 0) {
      await this.messagePartRepository.insert(
        workspaceId,
        dbParts as QueryDeepPartialEntity<AgentMessagePartEntity>[],
      );
    }
  }

  async findLatestSentUserMessage({
    threadId,
    workspaceId,
  }: {
    threadId: string;
    workspaceId: string;
  }): Promise<Pick<AgentMessageEntity, 'id' | 'turnId' | 'createdAt'> | null> {
    return this.messageRepository.findOne(workspaceId, {
      where: {
        threadId,
        role: AgentMessageRole.USER,
        status: AgentMessageStatus.SENT,
      },
      order: { createdAt: 'DESC', id: 'DESC' },
      select: ['id', 'turnId', 'createdAt'],
    });
  }

  async deleteAssistantMessagesForTurn({
    turnId,
    workspaceId,
  }: {
    turnId: string;
    workspaceId: string;
  }): Promise<void> {
    await this.messageRepository.delete(workspaceId, {
      turnId,
      role: AgentMessageRole.ASSISTANT,
    });
  }

  async hasMessageById({
    id,
    workspaceId,
  }: {
    id: string;
    workspaceId: string;
  }): Promise<boolean> {
    const existingMessage = await this.messageRepository.findOne(workspaceId, {
      where: { id },
      select: ['id'],
    });

    return isDefined(existingMessage);
  }

  async getMessagesForThread({
    threadId,
    userWorkspaceId,
    workspaceId,
    limit,
  }: {
    threadId: string;
    userWorkspaceId: string;
    workspaceId: string;
    // The newest N messages, oldest first. Omitted for the whole thread, which
    // is what the UI reads; the model is given a window instead.
    limit?: number;
  }) {
    // getThreadById enforces ownership; messages then scoped by both
    // threadId and workspaceId.
    await this.getThreadById({ threadId, userWorkspaceId, workspaceId });

    if (!isDefined(limit)) {
      return this.messageRepository.find(workspaceId, {
        where: { threadId },
        order: { processedAt: { direction: 'ASC', nulls: 'LAST' } },
        relations: ['parts', 'parts.file'],
      });
    }

    // A project thread runs for months, so the model is given the tail rather
    // than every message ever written. The window is taken newest-first and
    // then reversed, so the oldest message in it is the one that drops.
    const newestFirst = await this.messageRepository.find(workspaceId, {
      where: { threadId },
      order: { processedAt: { direction: 'DESC', nulls: 'LAST' } },
      relations: ['parts', 'parts.file'],
      take: limit,
    });

    return newestFirst.reverse();
  }

  async queueMessage({
    threadId,
    text: rawText,
    id,
    fileAttachments,
    workspaceId,
    userWorkspaceId,
  }: {
    threadId: string;
    text: string;
    id?: string;
    fileAttachments?: AiChatFileAttachment[];
    workspaceId: string;
    userWorkspaceId: string;
  }): Promise<AgentMessageEntity> {
    const { text } = scrubCredentialsFromText(rawText);

    const messageValues = {
      ...(id ? { id } : {}),
      threadId,
      turnId: null,
      role: AgentMessageRole.USER,
      agentId: null,
      status: AgentMessageStatus.QUEUED,
    };

    const insertResult = await this.messageRepository.insert(
      workspaceId,
      messageValues,
    );

    const savedMessageId = (id ?? insertResult.identifiers[0].id) as string;

    const validFiles =
      fileAttachments && fileAttachments.length > 0
        ? await this.fileRepository.find(workspaceId, {
            where: {
              id: In(fileAttachments.map((attachment) => attachment.id)),
            },
            select: ['id'],
          })
        : [];

    const validFileIds = new Set(validFiles.map((file) => file.id));

    const parts = [
      {
        messageId: savedMessageId,
        orderIndex: 0,
        type: 'text',
        textContent: text,
      },
      ...(fileAttachments ?? [])
        .filter((attachment) => validFileIds.has(attachment.id))
        .map((attachment, index) => ({
          messageId: savedMessageId,
          orderIndex: index + 1,
          type: 'file',
          fileId: attachment.id,
          fileFilename: attachment.filename,
        })),
    ];

    await this.messagePartRepository.insert(workspaceId, parts);

    await this.notifyThreadActivityUpdated({
      threadId,
      userWorkspaceId,
      workspaceId,
    });

    return {
      id: savedMessageId,
      ...messageValues,
      workspaceId,
    } as AgentMessageEntity;
  }

  async hasQueuedMessages({
    threadId,
    workspaceId,
  }: {
    threadId: string;
    workspaceId: string;
  }): Promise<boolean> {
    return this.messageRepository.existsBy(workspaceId, {
      threadId,
      status: AgentMessageStatus.QUEUED,
    });
  }

  async getQueuedMessages({
    threadId,
    workspaceId,
  }: {
    threadId: string;
    workspaceId: string;
  }): Promise<AgentMessageEntity[]> {
    return this.messageRepository.find(workspaceId, {
      where: {
        threadId,
        status: AgentMessageStatus.QUEUED,
      },
      order: { createdAt: 'ASC' },
      relations: ['parts', 'parts.file'],
    });
  }

  async findQueuedMessage({
    messageId,
    workspaceId,
  }: {
    messageId: string;
    workspaceId: string;
  }): Promise<AgentMessageEntity | null> {
    return this.messageRepository.findOne(workspaceId, {
      where: { id: messageId, status: AgentMessageStatus.QUEUED },
    });
  }

  async deleteQueuedMessage({
    messageId,
    workspaceId,
  }: {
    messageId: string;
    workspaceId: string;
  }): Promise<boolean> {
    const result = await this.messageRepository.delete(workspaceId, {
      id: messageId,
      status: AgentMessageStatus.QUEUED,
    });

    return (result.affected ?? 0) > 0;
  }

  async promoteQueuedMessage({
    messageId,
    threadId,
    workspaceId,
  }: {
    messageId: string;
    threadId: string;
    workspaceId: string;
  }): Promise<string | null> {
    const turnInsertResult = await this.turnRepository.insert(workspaceId, {
      threadId,
      agentId: null,
    });

    const savedTurnId = turnInsertResult.identifiers[0].id as string;

    const result = await this.messageRepository.update(
      workspaceId,
      { id: messageId, threadId, status: AgentMessageStatus.QUEUED },
      {
        status: AgentMessageStatus.SENT,
        processedAt: new Date(),
        turnId: savedTurnId,
      },
    );

    if ((result.affected ?? 0) === 0) {
      await this.turnRepository.delete(workspaceId, { id: savedTurnId });

      return null;
    }

    return savedTurnId;
  }

  async answerToolCall({
    threadId,
    toolCallId,
    response,
    streamId,
    workspaceId,
  }: {
    threadId: string;
    toolCallId: string;
    response: Record<string, unknown>;
    streamId: string;
    workspaceId: string;
  }): Promise<{
    turnId: string | null;
    rollback: { partId: string; previousOutput: Record<string, unknown> };
  }> {
    const pendingPart = await this.messagePartRepository.findOne(workspaceId, {
      where: { toolCallId },
      order: { createdAt: 'DESC' },
    });

    if (!pendingPart) {
      throw new AiException(
        'The tool call to answer could not be found',
        AiExceptionCode.MESSAGE_NOT_FOUND,
      );
    }

    const pausingTool = findAwaitingPausingTool({
      toolName: pendingPart.toolName,
      toolOutput: pendingPart.toolOutput,
    });

    if (!pausingTool) {
      throw new AiException(
        'No pending tool call to answer',
        AiExceptionCode.QUESTION_NOT_PENDING,
      );
    }

    const pausingToolCall = pausingTool.parseCall(
      pendingPart.toolInput,
      pendingPart.toolOutput,
    );

    if (!pausingToolCall) {
      throw new AiException(
        'The tool call to answer could not be read',
        AiExceptionCode.QUESTION_NOT_PENDING,
      );
    }

    const validation = pausingToolCall.validate(response);

    if (!validation.isValid) {
      throw new AiException(
        validation.errorMessage,
        AiExceptionCode.INVALID_QUESTION_ANSWER,
      );
    }

    const message = await this.messageRepository.findOne(workspaceId, {
      where: { id: pendingPart.messageId, threadId },
    });

    if (!message) {
      throw new AiException(
        'Message not found',
        AiExceptionCode.MESSAGE_NOT_FOUND,
      );
    }

    const previousOutput =
      (pendingPart.toolOutput as Record<string, unknown> | null) ?? {};

    const claim = await this.threadRepository.update(
      workspaceId,
      { id: threadId, pendingToolCallId: toolCallId },
      { pendingToolCallId: null, activeStreamId: streamId },
    );

    if ((claim.affected ?? 0) === 0) {
      throw new AiException(
        'No pending tool call to answer',
        AiExceptionCode.QUESTION_NOT_PENDING,
      );
    }

    // An answer that runs something is recorded as running first, so a failure
    // below can never leave it answerable a second time
    const runningOutput = pausingToolCall.toRunningToolResult?.(
      validation.output,
    );

    try {
      if (isDefined(runningOutput)) {
        await this.messagePartRepository.update(
          workspaceId,
          { id: pendingPart.id },
          { toolOutput: runningOutput },
        );
      }

      const completion = await pausingToolCall.complete({
        output: validation.output,
        context: {
          // The answer runs with the answering person's permissions
          executeTool: ({ toolName, args }) =>
            this.buildAnsweringToolContext({
              workspaceId,
              threadId,
            }).then((toolContext) =>
              this.toolRegistryService.resolveAndExecute(
                toolName,
                args,
                toolContext,
              ),
            ),
        },
      });

      await this.messagePartRepository.update(
        workspaceId,
        { id: pendingPart.id },
        { toolOutput: completion.toolResult },
      );

      return {
        turnId: message.turnId,
        rollback: { partId: pendingPart.id, previousOutput },
      };
    } catch (error) {
      await this.threadRepository
        .update(
          workspaceId,
          { id: threadId, activeStreamId: streamId },
          { pendingToolCallId: toolCallId, activeStreamId: null },
        )
        .catch(() => {});

      if (isDefined(runningOutput)) {
        await this.messagePartRepository
          .update(
            workspaceId,
            { id: pendingPart.id },
            { toolOutput: pausingToolCall.toInterruptedToolResult?.() },
          )
          .catch(() => {});
      }

      throw error;
    }
  }

  // A TIME wait needs no answer: once its time has passed the call closes on
  // its own and the turn resumes
  async resumeWaitedToolCall({
    threadId,
    toolCallId,
    streamId,
    workspaceId,
  }: {
    threadId: string;
    toolCallId: string;
    streamId: string;
    workspaceId: string;
  }): Promise<{ turnId: string | null } | null> {
    const pendingPart = await this.messagePartRepository.findOne(workspaceId, {
      where: { toolCallId },
      order: { createdAt: 'DESC' },
    });

    if (!pendingPart || pendingPart.toolName !== WAIT_FOR_DURATION_TOOL_NAME) {
      return null;
    }

    if (!isAwaitingPausingToolOutput(pendingPart.toolOutput)) {
      return null;
    }

    const claim = await this.threadRepository.update(
      workspaceId,
      { id: threadId, pendingToolCallId: toolCallId },
      { pendingToolCallId: null, activeStreamId: streamId },
    );

    if ((claim.affected ?? 0) === 0) {
      return null;
    }

    const previousOutput =
      (pendingPart.toolOutput as Record<string, unknown> | null) ?? {};

    await this.messagePartRepository.update(
      workspaceId,
      { id: pendingPart.id },
      {
        toolOutput: {
          ...previousOutput,
          success: true,
          message: 'The wait is over; continuing.',
          result: {
            ...((previousOutput.result as Record<string, unknown>) ?? {}),
            status: 'answered',
          },
        },
      },
    );

    const message = await this.messageRepository.findOne(workspaceId, {
      where: { id: pendingPart.messageId, threadId },
    });

    return { turnId: message?.turnId ?? null };
  }

  async restorePendingToolCall({
    threadId,
    toolCallId,
    streamId,
    workspaceId,
    rollback,
  }: {
    threadId: string;
    toolCallId: string;
    streamId: string;
    workspaceId: string;
    rollback: { partId: string; previousOutput: Record<string, unknown> };
  }): Promise<void> {
    await this.messagePartRepository
      .update(
        workspaceId,
        { id: rollback.partId },
        { toolOutput: rollback.previousOutput },
      )
      .catch(() => {});

    await this.threadRepository
      .update(
        workspaceId,
        { id: threadId, activeStreamId: streamId },
        { pendingToolCallId: toolCallId, activeStreamId: null },
      )
      .catch(() => {});
  }

  private buildAnsweringToolContext({
    workspaceId,
    threadId,
  }: {
    workspaceId: string;
    threadId: string;
  }): Promise<ToolContext> {
    return this.threadRepository
      .findOneOrFail(workspaceId, {
        where: { id: threadId },
        select: ['id', 'userWorkspaceId'],
      })
      .then(async (thread) => {
        const { actorContext, roleId, userId } =
          await this.agentActorContextService.buildUserAndAgentActorContext(
            thread.userWorkspaceId,
            workspaceId,
          );

        return {
          workspaceId,
          roleId,
          actorContext,
          userId,
          userWorkspaceId: thread.userWorkspaceId,
          threadId,
        };
      });
  }

  async updateThreadTitle({
    threadId,
    userWorkspaceId,
    workspaceId,
    title,
  }: {
    threadId: string;
    userWorkspaceId: string;
    workspaceId: string;
    title: string;
  }): Promise<AgentChatThreadEntity> {
    const trimmed = title.trim();

    if (trimmed.length === 0) {
      throw new AiException(
        'Chat thread title cannot be empty',
        AiExceptionCode.INVALID_CHAT_THREAD_TITLE,
      );
    }

    const result = await this.threadRepository.update(
      workspaceId,
      { id: threadId, userWorkspaceId },
      { title: trimmed },
    );

    if (result.affected === 0) {
      throw new AiException(
        'Thread not found',
        AiExceptionCode.THREAD_NOT_FOUND,
      );
    }

    const updated = await this.getThreadById({
      threadId,
      userWorkspaceId,
      workspaceId,
    });

    await this.broadcastThreadUpdated(updated, ['title'], userWorkspaceId);

    return updated;
  }

  async archiveThread({
    threadId,
    userWorkspaceId,
    workspaceId,
  }: {
    threadId: string;
    userWorkspaceId: string;
    workspaceId: string;
  }): Promise<AgentChatThreadEntity> {
    const thread = await this.getThreadById({
      threadId,
      userWorkspaceId,
      workspaceId,
    });

    if (thread.deletedAt) {
      return thread;
    }

    const deletedAt = new Date();

    const result = await this.threadRepository.update(
      workspaceId,
      { id: threadId, userWorkspaceId, deletedAt: IsNull() },
      { deletedAt, activeStreamId: null },
    );

    if ((result.affected ?? 0) === 0) {
      return thread;
    }

    thread.deletedAt = deletedAt;
    thread.activeStreamId = null;

    await this.broadcastThreadUpdated(thread, ['deletedAt'], userWorkspaceId);

    this.releaseThreadSandboxBestEffort(workspaceId, threadId);

    return thread;
  }

  // Starts the conversation over: the old thread is archived (still readable
  // in the app) and a fresh one takes its place, so the next turn sees none of
  // the old transcript. A pending question or wait is closed first, otherwise
  // the old thread would stay parked on a call nobody can answer any more.
  async resetThread({
    threadId,
    userWorkspaceId,
    workspaceId,
    projectId,
    title,
    clientContactId,
    lane,
  }: {
    threadId: string;
    userWorkspaceId: string;
    workspaceId: string;
    projectId?: string | null;
    title?: string | null;
    clientContactId?: string | null;
    lane?: 'recruiter' | 'client' | null;
  }): Promise<AgentChatThreadEntity> {
    const thread = await this.getThreadById({
      threadId,
      userWorkspaceId,
      workspaceId,
    });

    if (isDefined(thread.activeStreamId)) {
      await this.redisClientService
        .getClient()
        .publish(getCancelChannel(threadId, thread.activeStreamId), 'cancel');
    }

    if (isDefined(thread.pendingToolCallId)) {
      await this.closePendingToolCall({
        toolCallId: thread.pendingToolCallId,
        workspaceId,
      });
    }

    // Queued messages belong to the conversation being dropped
    await this.messageRepository.delete(workspaceId, {
      threadId,
      status: AgentMessageStatus.QUEUED,
    });

    await this.archiveThread({ threadId, userWorkspaceId, workspaceId });

    return this.createThread({
      userWorkspaceId,
      workspaceId,
      projectId: projectId ?? thread.projectId,
      title: title ?? thread.title,
      clientContactId: clientContactId ?? thread.clientContactId,
      lane: lane ?? thread.lane,
    });
  }

  // Closes a pending call nobody can answer on this channel (a form in a chat)
  // so the thread is not parked on it forever
  async skipPendingToolCall({
    threadId,
    toolCallId,
    workspaceId,
    message,
  }: {
    threadId: string;
    toolCallId: string;
    workspaceId: string;
    // What the agent reads as the outcome, when "skipped" would mislead it
    message?: string;
  }): Promise<void> {
    await this.closePendingToolCall({ toolCallId, workspaceId, message });

    await this.threadRepository.update(
      workspaceId,
      { id: threadId, pendingToolCallId: toolCallId },
      { pendingToolCallId: null },
    );
  }

  private async closePendingToolCall({
    toolCallId,
    workspaceId,
    message,
  }: {
    toolCallId: string;
    workspaceId: string;
    message?: string;
  }): Promise<void> {
    const pendingPart = await this.messagePartRepository.findOne(workspaceId, {
      where: { toolCallId },
      order: { createdAt: 'DESC' },
    });

    if (!pendingPart) {
      return;
    }

    const pausingTool = findAwaitingPausingTool({
      toolName: pendingPart.toolName,
      toolOutput: pendingPart.toolOutput,
    });

    if (!pausingTool) {
      return;
    }

    const pausingToolCall = pausingTool.parseCall(
      pendingPart.toolInput,
      pendingPart.toolOutput,
    );

    if (!pausingToolCall) {
      return;
    }

    await this.messagePartRepository
      .update(
        workspaceId,
        { id: pendingPart.id },
        {
          toolOutput: {
            ...pausingToolCall.toSkippedToolResult(),
            ...(message ? { message } : {}),
          },
        },
      )
      .catch(() => {});
  }

  async unarchiveThread({
    threadId,
    userWorkspaceId,
    workspaceId,
  }: {
    threadId: string;
    userWorkspaceId: string;
    workspaceId: string;
  }): Promise<AgentChatThreadEntity> {
    const thread = await this.getThreadById({
      threadId,
      userWorkspaceId,
      workspaceId,
    });

    if (!thread.deletedAt) {
      return thread;
    }

    const result = await this.threadRepository.update(
      workspaceId,
      { id: threadId, userWorkspaceId, deletedAt: Not(IsNull()) },
      { deletedAt: null },
    );

    if ((result.affected ?? 0) === 0) {
      return thread;
    }

    thread.deletedAt = null;

    await this.broadcastThreadUpdated(thread, ['deletedAt'], userWorkspaceId);

    return thread;
  }

  async hardDeleteThread({
    threadId,
    userWorkspaceId,
    workspaceId,
  }: {
    threadId: string;
    userWorkspaceId: string;
    workspaceId: string;
  }): Promise<void> {
    const thread = await this.threadRepository.findOne(workspaceId, {
      where: { id: threadId, userWorkspaceId },
    });

    if (!thread) {
      throw new AiException(
        'Thread not found',
        AiExceptionCode.THREAD_NOT_FOUND,
      );
    }

    const result = await this.threadRepository.delete(workspaceId, {
      id: threadId,
      userWorkspaceId,
    });

    if ((result.affected ?? 0) === 0) {
      this.logger.warn(
        `hardDeleteThread: thread ${threadId} vanished between fetch and delete`,
      );

      return;
    }

    await this.workspaceEventBroadcaster.broadcast({
      workspaceId: thread.workspaceId,
      events: [
        {
          type: 'deleted',
          entityName: 'agentChatThread',
          recordId: threadId,
          recipientUserWorkspaceIds: [userWorkspaceId],
          properties: {
            before: serializeThreadForBroadcast(thread, null),
          },
        },
      ],
    });

    this.releaseThreadSandboxBestEffort(workspaceId, threadId);
  }

  private releaseThreadSandboxBestEffort(
    workspaceId: string,
    threadId: string,
  ): void {
    void this.codeInterpreterService
      .releaseThreadSandbox(workspaceId, threadId)
      .catch((error) =>
        this.logger.warn(
          `Failed to release code interpreter sandbox for thread ${threadId}: ${
            error instanceof Error ? error.message : String(error)
          }`,
        ),
      );
  }

  async notifyThreadActivityUpdated({
    threadId,
    userWorkspaceId,
    workspaceId,
  }: {
    threadId: string;
    userWorkspaceId: string;
    workspaceId: string;
  }): Promise<void> {
    const thread = await this.getThreadById({
      threadId,
      userWorkspaceId,
      workspaceId,
    });

    await this.broadcastThreadUpdated(
      thread,
      ['lastMessageAt'],
      userWorkspaceId,
    );
  }

  async notifyThreadUsageUpdated({
    threadId,
    userWorkspaceId,
    workspaceId,
  }: {
    threadId: string;
    userWorkspaceId: string;
    workspaceId: string;
  }): Promise<void> {
    const thread = await this.getThreadById({
      threadId,
      userWorkspaceId,
      workspaceId,
    });

    await this.broadcastThreadUpdated(
      thread,
      [
        'totalInputTokens',
        'totalOutputTokens',
        'totalInputCredits',
        'totalOutputCredits',
        'conversationSize',
        'contextWindowTokens',
      ],
      userWorkspaceId,
    );
  }

  private async broadcastThreadUpdated(
    thread: AgentChatThreadEntity,
    updatedFields: (keyof AgentChatThreadDTO)[],
    userWorkspaceId: string,
  ): Promise<void> {
    const lastMessageAt = await this.getLastMessageAtForThread({
      threadId: thread.id,
      workspaceId: thread.workspaceId,
    });

    await this.workspaceEventBroadcaster.broadcast({
      workspaceId: thread.workspaceId,
      events: [
        {
          type: 'updated',
          entityName: 'agentChatThread',
          recordId: thread.id,
          recipientUserWorkspaceIds: [userWorkspaceId],
          properties: {
            updatedFields,
            after: serializeThreadForBroadcast(thread, lastMessageAt),
          },
        },
      ],
    });
  }

  async generateTitleIfNeeded({
    threadId,
    messageContent,
    workspaceId,
  }: {
    threadId: string;
    messageContent: string;
    workspaceId: string;
  }): Promise<string | null> {
    const thread = await this.threadRepository.findOne(workspaceId, {
      where: { id: threadId },
    });

    if (!thread || thread.title || !messageContent) {
      return null;
    }

    const title = await this.titleGenerationService.generateThreadTitle(
      messageContent,
      workspaceId,
      thread.userWorkspaceId,
    );

    await this.threadRepository.update(
      workspaceId,
      { id: threadId },
      { title },
    );

    await this.broadcastThreadUpdated(
      { ...thread, title },
      ['title'],
      thread.userWorkspaceId,
    );

    return title;
  }
}
