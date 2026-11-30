import { Injectable, Logger } from '@nestjs/common';
import { InjectDataSource, InjectRepository } from '@nestjs/typeorm';

import { randomUUID } from 'crypto';
import { appendFileSync } from 'fs';
import { DataSource, Repository } from 'typeorm';

import { UserWorkspaceEntity } from 'src/engine/core-modules/user-workspace/user-workspace.entity';
import { WorkspaceEntity } from 'src/engine/core-modules/workspace/workspace.entity';
import { AiBillingService } from 'src/engine/metadata-modules/ai/ai-billing/services/ai-billing.service';
import { AgentChatService } from 'src/engine/metadata-modules/ai/ai-chat/services/agent-chat.service';
import { AgentChatStreamingService } from 'src/engine/metadata-modules/ai/ai-chat/services/agent-chat-streaming.service';
import { WorkspaceDomainsService } from 'src/engine/core-modules/domain/workspace-domains/services/workspace-domains.service';
import { getWorkspaceSchemaName } from 'src/engine/workspace-datasource/utils/get-workspace-schema-name.util';
import { AiModelRegistryService } from 'src/engine/metadata-modules/ai/ai-models/services/ai-model-registry.service';
import type { AskQuestionItem, AskQuestionResponse } from 'twenty-shared/ai';

import { WhatsappCloudSenderService } from './whatsapp-cloud-sender.service';
import { createWhatsappSignupRef } from './utils/whatsapp-signup-ref.util';

const REPLY_TIMEOUT_MS = 240_000;
const POLL_INTERVAL_MS = 2_000;
const DEBUG_LOG_PATH = '/tmp/wa-agent.log';

type WhatsappInboundMessage = {
  id?: string;
  from?: string;
  type?: string;
  text?: { body?: string };
  button?: { text?: string; payload?: string };
  interactive?: {
    type?: string;
    button_reply?: { id?: string; title?: string };
    list_reply?: { id?: string; title?: string };
  };
};

export type WhatsappChangeValue = {
  metadata?: { phone_number_id?: string; display_phone_number?: string };
  messages?: WhatsappInboundMessage[];
  contacts?: Array<{ profile?: { name?: string }; wa_id?: string }>;
};

type StoredToolOutput = { result?: { question?: AskQuestionItem } } | null;

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

@Injectable()
export class WhatsappAgentService {
  private readonly logger = new Logger(WhatsappAgentService.name);
  private readonly seenWamids = new Map<string, number>();
  private readonly threadProjectUrls = new Map<string, string>();

  private readonly agentPhoneNumberId =
    process.env.WHATSAPP_AGENT_PHONE_NUMBER_ID ?? '';

  constructor(
    private readonly agentChatService: AgentChatService,
    private readonly agentChatStreamingService: AgentChatStreamingService,
    private readonly aiModelRegistryService: AiModelRegistryService,
    private readonly aiBillingService: AiBillingService,
    private readonly workspaceDomainsService: WorkspaceDomainsService,
    private readonly whatsappCloudSenderService: WhatsappCloudSenderService,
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
    const wamid = message.id;

    if (isNonEmpty(wamid) && this.isDuplicate(wamid)) {
      this.debug('duplicate-wamid', { wamid });
      return;
    }

    const phoneE164 = `+${fromPhone.replace(/\D/g, '')}`;

    try {
      await this.routeMessage({ message, phoneE164, fromPhone });
    } catch (error) {
      this.debug('handler-error', { error: errorMessage(error) });
      this.logger.error(
        `WhatsApp agent inbound failed: ${errorMessage(error)}`,
      );
      await this.sendText(
        fromPhone,
        'Sorry — something went wrong on my side. Try again in a moment.',
      );
    }
  }

  private async routeMessage({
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

    const text = extractText(message);

    if (!isNonEmpty(text)) {
      await this.sendText(
        fromPhone,
        'I can only read text messages for now — voice notes and files are coming.',
      );
      return;
    }

    this.debug('inbound', {
      phoneE164,
      workspaceId: workspace.id,
      text: text.slice(0, 120),
    });

    await this.userWorkspaceRepository.update(userWorkspace.id, {
      whatsappLastInboundAt: new Date(),
    });

    const threadId = await this.resolveThread(userWorkspace, workspace.id);
    const startedAt = new Date();
    const modelId = workspace.smartModel;

    this.aiModelRegistryService.validateModelAvailability(modelId, workspace);
    await this.aiBillingService.assertHasAvailableCreditsOrThrow(
      workspace.id,
      modelId,
    );

    // A pending question must be answered, not queued behind — otherwise the thread stalls forever.
    const pendingQuestion = await this.getPendingQuestion(threadId);

    if (pendingQuestion) {
      const answer = buildAnswer(text, pendingQuestion.questions);

      if (answer === null) {
        await this.sendText(
          fromPhone,
          renderPendingQuestionPrompt(pendingQuestion.questions),
        );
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

      if (isNonEmpty(answeredReply)) {
        await this.sendFormattedReply({
          to: fromPhone,
          workspace,
          text: answeredReply,
          threadId,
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

    if (!isNonEmpty(reply)) {
      await this.sendText(
        fromPhone,
        'That took longer than I can hold the chat open. Try asking again in a moment.',
      );
      return;
    }

    await this.sendFormattedReply({
      to: fromPhone,
      workspace,
      text: reply,
      threadId,
    });
  }

  private async resolveThread(
    userWorkspace: UserWorkspaceEntity,
    workspaceId: string,
  ): Promise<string> {
    if (isNonEmpty(userWorkspace.whatsappActiveThreadId)) {
      const existing: Array<{ id: string; deletedAt: Date | null }> =
        await this.dataSource.query(
          `SELECT id, "deletedAt" FROM core."agentChatThread" WHERE id = $1 AND "workspaceId" = $2 LIMIT 1`,
          [userWorkspace.whatsappActiveThreadId, workspaceId],
        );

      if (existing[0] && !existing[0].deletedAt) {
        return existing[0].id;
      }
    }

    const thread = await this.agentChatService.createThread({
      userWorkspaceId: userWorkspace.id,
      workspaceId,
    });

    await this.userWorkspaceRepository.update(userWorkspace.id, {
      whatsappActiveThreadId: thread.id,
    });

    return thread.id;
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

  private async waitForReply({
    threadId,
    since,
  }: {
    threadId: string;
    since: Date;
  }): Promise<string | null> {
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
        return text;
      }
    }

    return null;
  }

  private async sendFormattedReply({
    to,
    workspace,
    text,
    threadId,
  }: {
    to: string;
    workspace: WorkspaceEntity;
    text: string;
    threadId: string;
  }): Promise<void> {
    const formatted = formatForWhatsapp(text);
    const matchedUrl = await this.findProjectUrl(workspace, text).catch(
      () => null,
    );

    if (isNonEmpty(matchedUrl)) {
      this.threadProjectUrls.set(threadId, matchedUrl);
    }

    // Keep linking to the project once the agent has committed to it, even when a later
    // progress message no longer mentions the name.
    const projectUrl =
      matchedUrl ?? this.threadProjectUrls.get(threadId) ?? null;

    await this.sendText(
      to,
      projectUrl ? `${formatted}\n\nOpen in Arxena → ${projectUrl}` : formatted,
    );
  }

  private async findProjectUrl(
    workspace: WorkspaceEntity,
    text: string,
  ): Promise<string | null> {
    const schema = getWorkspaceSchemaName(workspace.id);
    const rows: Array<{ id: string; name: string | null }> =
      await this.dataSource.query(
        `SELECT id, name FROM "${schema}"."_project" WHERE "deletedAt" IS NULL LIMIT 500`,
      );

    if (rows.length === 0) {
      return null;
    }

    const lowered = text.toLowerCase();
    const match = rows
      .filter(
        (row) =>
          typeof row.name === 'string' &&
          row.name.length > 3 &&
          lowered.includes(row.name.toLowerCase()),
      )
      .sort(
        (left, right) => (right.name ?? '').length - (left.name ?? '').length,
      )[0];

    if (!match) {
      return null;
    }

    return this.workspaceDomainsService
      .buildWorkspaceURL({
        workspace,
        pathname: `/objects/projects/${match.id}`,
      })
      .toString();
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
      await this.sendText(
        fromPhone,
        'Arxena is invite-only. Ask your admin to invite this number — they will need the email you sign in with.',
      );
      return;
    }

    const signupUrl = `${frontendUrl.replace(/\/$/, '')}/welcome?ref=${signupRef.ref}&sig=${signupRef.sig}`;

    await this.sendText(
      fromPhone,
      `Hey — I don't have an Arxena account for this number yet. Sign up (or sign in) here and I'll connect this WhatsApp to your workspace:\n\n${signupUrl}`,
    );
  }

  private async sendText(to: string, body: string): Promise<void> {
    await this.whatsappCloudSenderService.sendText(to, body);
  }

  private isDuplicate(wamid: string): boolean {
    const now = Date.now();
    const seenAt = this.seenWamids.get(wamid);

    if (seenAt && now - seenAt < 24 * 60 * 60 * 1000) {
      return true;
    }

    this.seenWamids.set(wamid, now);

    if (this.seenWamids.size > 1000) {
      for (const [key, value] of this.seenWamids) {
        if (now - value > 24 * 60 * 60 * 1000) {
          this.seenWamids.delete(key);
        }
      }
    }

    return false;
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

const isNonEmpty = (value?: string | null): value is string =>
  typeof value === 'string' && value.trim().length > 0;

const errorMessage = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);

const extractText = (message: WhatsappInboundMessage): string | null => {
  if (isNonEmpty(message.text?.body)) {
    return message.text.body;
  }

  if (isNonEmpty(message.button?.text)) {
    return message.button.text;
  }

  const interactiveReply =
    message.interactive?.button_reply ?? message.interactive?.list_reply;

  if (isNonEmpty(interactiveReply?.title)) {
    return interactiveReply.title;
  }

  return null;
};

const buildAnswer = (
  text: string,
  questions: AskQuestionItem[],
): AskQuestionResponse | null => {
  const question = questions[0];

  if (!question) {
    return null;
  }

  const tokens = text
    .split(/[,;\n]+|\band\b/gi)
    .map((token) => token.trim())
    .filter((token) => token.length > 0);

  const numeric = /^\d+$/.test(text.trim())
    ? Number.parseInt(text.trim(), 10)
    : null;

  if (numeric !== null && numeric >= 1 && numeric <= question.options.length) {
    return { selectedOptionIndices: [numeric - 1] };
  }

  const matchingIndices = tokens
    .map((token) =>
      question.options.findIndex(
        (option) =>
          option.label.toLowerCase() === token.toLowerCase() ||
          option.label.toLowerCase().startsWith(token.toLowerCase()),
      ),
    )
    .filter((index) => index >= 0);

  if (matchingIndices.length > 0) {
    return question.allowMultiSelect === true
      ? { selectedOptionIndices: [...new Set(matchingIndices)] }
      : { selectedOptionIndices: [matchingIndices[0]] };
  }

  // The user can always type an answer, so free text is the fallback rather
  // than a failure
  return text.trim().length > 0
    ? { selectedOptionIndices: [], freeText: text.trim() }
    : null;
};

const renderPendingQuestionPrompt = (questions: AskQuestionItem[]): string => {
  const lines = ['I need a quick answer before I can run this:', ''];

  questions.forEach((question) => {
    lines.push(question.question);
    question.options.forEach((option, optionIndex) => {
      lines.push(
        `   ${optionIndex + 1}) ${option.label}${option.isRecommended ? ' (recommended)' : ''}`,
      );
    });
    lines.push('');
  });

  lines.push(`Reply with the number of your choice, or type your own answer.`);

  return lines.join('\n');
};

// WhatsApp renders *bold*, _italic_ and plain lines. Markdown tables and headings are noise there.
export const formatForWhatsapp = (markdown: string): string => {
  const lines = markdown.split('\n');
  const output: string[] = [];

  for (const rawLine of lines) {
    const line = rawLine.trimEnd();

    if (/^\s*\|?[\s:-]*\|[\s:|-]*\|?\s*$/.test(line) && line.includes('|')) {
      continue;
    }

    if (/^\s*#{1,6}\s+/.test(line)) {
      output.push(`*${line.replace(/^\s*#{1,6}\s+/, '').trim()}*`);
      continue;
    }

    if (line.trim().startsWith('|') && line.trim().endsWith('|')) {
      const cells = line
        .split('|')
        .map((cell) => cell.trim())
        .filter((cell) => cell.length > 0);

      if (cells.length > 1) {
        output.push(`${cells[0]}: ${cells.slice(1).join(' · ')}`);
        continue;
      }
    }

    output.push(
      line
        .replace(/\*\*(.+?)\*\*/g, '*$1*')
        .replace(/\[([^\]]+)\]\((https?:\/\/[^)]+)\)/g, '$1 ($2)')
        .replace(/`([^`]+)`/g, '$1'),
    );
  }

  return output
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
};
