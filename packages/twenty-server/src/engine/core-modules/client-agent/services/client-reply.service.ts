import { Injectable, Logger } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';

import { DataSource } from 'typeorm';

import { InjectCacheStorage } from 'src/engine/core-modules/cache-storage/decorators/cache-storage.decorator';
import { CacheStorageService } from 'src/engine/core-modules/cache-storage/services/cache-storage.service';
import { CacheStorageNamespace } from 'src/engine/core-modules/cache-storage/types/cache-storage-namespace.enum';
import {
  type ClientReply,
  type ClientReplyPart,
  readClientReply,
} from 'src/engine/core-modules/client-agent/utils/read-client-reply.util';
import { ReplyCheckService } from 'src/engine/core-modules/reply-check/reply-check.service';
import {
  type ReplyAttempt,
  type ReplyCheckTurn,
} from 'src/engine/core-modules/reply-check/types/reply-check.type';
import {
  buildRewriteRequest,
  toReplyCheckTurn,
} from 'src/engine/core-modules/reply-check/utils/build-reply-check-conversation.util';
import { UsageOperationType } from 'src/engine/core-modules/usage/enums/usage-operation-type.enum';
import { AgentMessageLogService } from 'src/engine/core-modules/whatsapp-agent/agent-message-log.service';
import { formatForWhatsapp } from 'src/engine/core-modules/whatsapp-agent/utils/whatsapp-agent-reply.util';
import { type WorkspaceEntity } from 'src/engine/core-modules/workspace/workspace.entity';
import { AiSdkExecutionService } from 'src/engine/metadata-modules/ai/ai-billing/services/ai-sdk-execution.service';
import { CHAT_SYSTEM_PROMPTS } from 'src/engine/metadata-modules/ai/ai-chat/constants/chat-system-prompts.const';
import { AI_TELEMETRY_CONFIG } from 'src/engine/metadata-modules/ai/ai-models/constants/ai-telemetry.const';
import { AiModelRegistryService } from 'src/engine/metadata-modules/ai/ai-models/services/ai-model-registry.service';

const REPLY_CLAIM_TTL_MS = 24 * 60 * 60 * 1000;
const MAX_TRANSCRIPT_MESSAGES = 20;
const REWRITE_TIMEOUT_MS = 60_000;

const SPEAKER_LABELS: Record<ReplyCheckTurn['from'], string> = {
  us: 'You',
  them: 'Client',
  recruiter_instruction: 'Recruiter, to you',
  attachment: 'File',
};

// What happens to a client chat reply between the agent writing it and WhatsApp
@Injectable()
export class ClientReplyService {
  private readonly logger = new Logger(ClientReplyService.name);

  constructor(
    @InjectDataSource()
    private readonly dataSource: DataSource,
    @InjectCacheStorage(CacheStorageNamespace.EngineClientLane)
    private readonly cache: CacheStorageService,
    private readonly agentMessageLogService: AgentMessageLogService,
    private readonly replyCheckService: ReplyCheckService,
    private readonly aiModelRegistryService: AiModelRegistryService,
    private readonly aiSdkExecutionService: AiSdkExecutionService,
  ) {}

  async read(messageId: string): Promise<ClientReply> {
    const parts: ClientReplyPart[] = await this.dataSource.query(
      `SELECT id, type, "textContent", "toolOutput" FROM core."agentMessagePart"
       WHERE "messageId" = $1 ORDER BY "orderIndex" ASC`,
      [messageId],
    );

    return readClientReply(messageId, parts);
  }

  // Two messages from the client can both be waiting for the thread's latest
  // reply. Only the first to claim it sends it.
  async claim(messageId: string): Promise<boolean> {
    try {
      return await this.cache.setIfAbsent(
        `client-reply-sent:${messageId}`,
        true,
        REPLY_CLAIM_TTL_MS,
      );
    } catch (error) {
      this.logger.warn(
        `Could not claim client reply ${messageId}, sending it: ${this.describe(error)}`,
      );

      return true;
    }
  }

  // Returns the text to send
  async improve({
    workspace,
    phoneE164,
    reply,
    systemPrompt = `${CHAT_SYSTEM_PROMPTS.WHATSAPP_COMMON}\n\n${CHAT_SYSTEM_PROMPTS.WHATSAPP_CLIENT}`,
    instruction,
  }: {
    workspace: WorkspaceEntity;
    phoneE164: string;
    reply: ClientReply;
    systemPrompt?: string;
    // What the recruiter asked for, when the client did not write first
    instruction?: string;
  }): Promise<string> {
    const draft = formatForWhatsapp(reply.text);
    // Read once, and before the reply itself is logged as part of it
    let conversation: Promise<ReplyCheckTurn[]> | undefined;
    const getConversation = () =>
      (conversation ??= this.readConversation(
        workspace.id,
        phoneE164,
        instruction,
      ));

    const text = await this.replyCheckService.improve({
      workspaceId: workspace.id,
      lane: 'client',
      draft,
      getConversation,
      write: async (attempt) =>
        formatForWhatsapp(
          await this.writeAgain({
            workspace,
            systemPrompt,
            conversation: await getConversation(),
            attempt,
            toolResults: reply.toolResults,
          }),
        ),
    });

    if (text === draft) {
      return reply.text;
    }

    await this.replaceSavedText(reply, text);

    return text;
  }

  private async readConversation(
    workspaceId: string,
    phoneE164: string,
    instruction?: string,
  ): Promise<ReplyCheckTurn[]> {
    const messages = await this.agentMessageLogService.findClientMessages(
      workspaceId,
      phoneE164,
      MAX_TRANSCRIPT_MESSAGES,
    );

    return [
      ...messages
        .reverse()
        .map(({ direction, body }) => toReplyCheckTurn(direction, body)),
      ...(instruction
        ? [{ from: 'recruiter_instruction' as const, text: instruction }]
        : []),
    ];
  }

  // One plain call. Running the agent turn again could log a role or notify
  // the recruiter twice.
  private async writeAgain({
    workspace,
    systemPrompt,
    conversation,
    attempt,
    toolResults,
  }: {
    workspace: WorkspaceEntity;
    systemPrompt: string;
    conversation: ReplyCheckTurn[];
    attempt: ReplyAttempt;
    toolResults: string[];
  }): Promise<string> {
    const { model, modelId } =
      await this.aiModelRegistryService.resolveModelForAgentInWorkspace(
        { modelId: workspace.smartModel },
        workspace.id,
      );
    const transcript = conversation
      .map(({ from, text }) => `${SPEAKER_LABELS[from]}: ${text}`)
      .join('\n');
    const { text } = await this.aiSdkExecutionService.generateText({
      workspaceId: workspace.id,
      modelId,
      operationType: UsageOperationType.AI_CHAT_TOKEN,
      options: {
        model,
        system: systemPrompt,
        prompt: `[The conversation so far]\n${transcript}\n\n${buildRewriteRequest(attempt, toolResults)}`,
        abortSignal: AbortSignal.timeout(REWRITE_TIMEOUT_MS),
        experimental_telemetry: AI_TELEMETRY_CONFIG,
      },
    });

    return text;
  }

  // The thread is what the agent reads on the next turn. It must hold what the
  // client got, and a rejected draft left there would be copied.
  private async replaceSavedText(
    { messageId, textPartIds }: ClientReply,
    text: string,
  ): Promise<void> {
    try {
      await this.dataSource.query(
        `UPDATE core."agentMessagePart"
         SET "textContent" = CASE WHEN id = $1 THEN $2 ELSE '' END
         WHERE id = ANY($3::uuid[])`,
        [textPartIds[0], text, textPartIds],
      );
    } catch (error) {
      this.logger.error(
        `Client reply ${messageId} was rewritten but the thread keeps the old text: ${this.describe(error)}`,
      );
    }
  }

  private describe(error: unknown): string {
    return error instanceof Error ? error.message : String(error);
  }
}
