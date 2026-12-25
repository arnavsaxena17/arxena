import { Injectable, Logger } from '@nestjs/common';
import { InjectDataSource, InjectRepository } from '@nestjs/typeorm';

import { randomUUID } from 'crypto';
import { DataSource, Repository } from 'typeorm';

import { FileFolder } from 'twenty-shared/types';

import { ClientAgentRouterService } from 'src/engine/core-modules/client-agent/client-agent-router.service';
import { isChatSimulationEnabled } from 'src/engine/core-modules/arx-chat/utils/chat-simulation.util';
import { getChatSimulationPhone } from 'src/engine/core-modules/whatsapp-agent/whatsapp-simulation-context';
import { ClientAccessService } from 'src/engine/core-modules/client-agent/services/client-access.service';
import { ClientLaneGuardService } from 'src/engine/core-modules/client-agent/services/client-lane-guard.service';
import {
  ClientPromptService,
  type ClientChatStage,
} from 'src/engine/core-modules/client-agent/services/client-prompt.service';
import { FileService } from 'src/engine/core-modules/file/services/file.service';
import { UserWorkspaceEntity } from 'src/engine/core-modules/user-workspace/user-workspace.entity';
import { AgentMessageLogService } from 'src/engine/core-modules/whatsapp-agent/agent-message-log.service';
import { WhatsappCloudSenderService } from 'src/engine/core-modules/whatsapp-agent/whatsapp-cloud-sender.service';
import {
  errorMessage,
  extractImageFilesFromToolOutput,
  formatForWhatsapp,
  isNonEmpty,
  type WhatsappReplyFile,
} from 'src/engine/core-modules/whatsapp-agent/utils/whatsapp-agent-reply.util';
import { WorkspaceEntity } from 'src/engine/core-modules/workspace/workspace.entity';
import { AgentChatStreamingService } from 'src/engine/metadata-modules/ai/ai-chat/services/agent-chat-streaming.service';
import { AiModelRegistryService } from 'src/engine/metadata-modules/ai/ai-models/services/ai-model-registry.service';
import { getWorkspaceSchemaName } from 'src/engine/workspace-datasource/utils/get-workspace-schema-name.util';

const REPLY_TIMEOUT_MS = 240_000;
const POLL_INTERVAL_MS = 2_000;

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

export type ClientOutboundTarget = {
  workspaceId: string;
  projectId: string | null;
  clientContactId: string;
};

export type ClientOutboundResult =
  | { sent: true; threadId: string; text: string }
  | { sent: false; reason: string };

// The outbound half of the client lane: the recruiter's main agent drives a
// client conversation through the same prompt and tool allowlist the inbound
// lane uses. The client lane is the only writer to the client's WhatsApp.
@Injectable()
export class ClientOutboundService {
  private readonly logger = new Logger(ClientOutboundService.name);

  private readonly agentPhoneNumberId =
    process.env.FACEBOOK_WHATSAPP_PHONE_NUMBER_ID?.trim() ?? '';
  private readonly agentDisplayPhone =
    this.agentPhoneNumberId || 'whatsapp-client-agent';

  constructor(
    private readonly clientAgentRouterService: ClientAgentRouterService,
    private readonly clientPromptService: ClientPromptService,
    private readonly clientLaneGuardService: ClientLaneGuardService,
    private readonly agentChatStreamingService: AgentChatStreamingService,
    private readonly aiModelRegistryService: AiModelRegistryService,
    private readonly whatsappCloudSenderService: WhatsappCloudSenderService,
    private readonly agentMessageLogService: AgentMessageLogService,
    private readonly fileService: FileService,
    @InjectRepository(UserWorkspaceEntity)
    private readonly userWorkspaceRepository: Repository<UserWorkspaceEntity>,
    @InjectRepository(WorkspaceEntity)
    private readonly workspaceRepository: Repository<WorkspaceEntity>,
    @InjectDataSource()
    private readonly dataSource: DataSource,
    private readonly clientAccessService: ClientAccessService,
  ) {}

  // Starts a client conversation stage (startClientChat / shareShortlist /
  // requestFeedback) on the client's project thread. The prompt is rendered
  // from CLIENT_CHAT_PROMPT + the stage, and the reply is delivered to the
  // client's WhatsApp.
  async startClientChat({
    workspaceId,
    projectId,
    clientContactId,
    stage,
    instruction,
  }: {
    workspaceId: string;
    projectId: string | null;
    clientContactId: string;
    stage: ClientChatStage;
    instruction?: string | null;
  }): Promise<ClientOutboundResult> {
    const target = await this.resolveTarget({
      workspaceId,
      projectId,
      clientContactId,
    });

    if (!target) {
      return { sent: false, reason: 'Client contact has no reachable WhatsApp' };
    }

    if (
      await this.clientLaneGuardService.isOptedOut({
        workspaceId,
        clientContactId,
      })
    ) {
      return { sent: false, reason: 'Client has opted out of WhatsApp' };
    }

    const allowed = await this.clientLaneGuardService.consumeOutboundSlot({
      workspaceId,
      clientContactId,
      projectId,
    });

    if (!allowed) {
      return { sent: false, reason: 'Client outbound rate limit reached' };
    }

    const prompt = await this.clientPromptService.buildClientChatPrompt({
      workspaceId,
      projectId,
      clientContactId,
      stage,
      instruction,
    });

    const route = await this.clientAgentRouterService.routeToProject({
      workspaceId,
      userWorkspaceId: target.userWorkspaceId,
      clientContactId,
      projectId,
      routedBy: 'desk',
    });

    const workspace = await this.workspaceRepository.findOne({
      where: { id: workspaceId },
    });

    if (!workspace) {
      return { sent: false, reason: 'Workspace not found' };
    }

    const startedAt = new Date();

    await this.agentChatStreamingService.streamAgentChat({
      threadId: route.threadId,
      userWorkspaceId: target.userWorkspaceId,
      workspace,
      text: prompt,
      browsingContext: {
        type: 'whatsapp',
        lane: 'client',
        clientContactId,
        simulation: isChatSimulationEnabled(),
        phone: getChatSimulationPhone(),
      },
      messageId: randomUUID(),
      systemPromptOverride: prompt,
    });

    const reply = await this.waitForReply({
      threadId: route.threadId,
      since: startedAt,
    });

    if (!reply) {
      return {
        sent: false,
        reason: 'The client lane did not produce a reply in time',
      };
    }

    await this.deliverToClient({
      to: target.phoneDigits,
      workspaceId,
      projectId,
      threadId: route.threadId,
      clientContactId,
      text: reply.text,
      files: reply.files,
    });

    this.clientLaneGuardService.audit({
      workspaceId,
      action: 'STAGE_STARTED',
      clientContactId,
      projectId: projectId ?? undefined,
      stage,
    });

    return { sent: true, threadId: route.threadId, text: reply.text };
  }

  // Sends a recruiter-authored message to the client through the client lane,
  // so the client prompt and guardrails still apply.
  async sendClientMessage({
    workspaceId,
    projectId,
    clientContactId,
    message,
  }: {
    workspaceId: string;
    projectId: string | null;
    clientContactId: string;
    message: string;
  }): Promise<ClientOutboundResult> {
    return this.startClientChat({
      workspaceId,
      projectId,
      clientContactId,
      stage: 'startClientChat',
      instruction: message,
    });
  }

  // Sends a file to the client on WhatsApp through the client lane. The file
  // is read from the AgentChat folder, which is where uploads and inbound
  // media land.
  async sendClientFile({
    workspaceId,
    projectId,
    clientContactId,
    fileId,
    caption,
  }: {
    workspaceId: string;
    projectId: string | null;
    clientContactId: string;
    fileId: string;
    caption?: string | null;
  }): Promise<ClientOutboundResult> {
    const target = await this.resolveTarget({
      workspaceId,
      projectId,
      clientContactId,
    });

    if (!target) {
      return { sent: false, reason: 'Client contact has no reachable WhatsApp' };
    }

    if (
      await this.clientLaneGuardService.isOptedOut({
        workspaceId,
        clientContactId,
      })
    ) {
      return { sent: false, reason: 'Client has opted out of WhatsApp' };
    }

    const file = await this.fileService.getFileContentById({
      fileId,
      workspaceId,
      fileFolder: FileFolder.AgentChat,
    });

    if (!file) {
      return { sent: false, reason: 'File not found' };
    }

    const kind = file.mimeType.startsWith('image/') ? 'image' : 'document';
    const sent = await this.whatsappCloudSenderService.sendMedia({
      to: target.phoneDigits,
      kind,
      buffer: file.buffer,
      filename: `file-${fileId}`,
      mimeType: file.mimeType,
      caption: caption ?? undefined,
    });

    if (!sent) {
      return { sent: false, reason: 'WhatsApp rejected the file' };
    }

    await this.agentMessageLogService.log({
      workspaceId,
      direction: 'out',
      recruiterId: null,
      projectId,
      phoneFrom: this.agentDisplayPhone,
      phoneTo: `+${target.phoneDigits}`,
      text: caption ?? `[file: ${fileId}]`,
      externalMessageId: sent.messageId,
      messageObj: { threadId: null, replyToMessageId: null, routedBy: 'agent' },
      lane: 'client',
      clientContactId,
    });

    return { sent: true, threadId: '', text: caption ?? '' };
  }

  // Shares a shortlist with the client: marks the approved candidates as
  // shared on the candidate row, then drives the shareShortlist stage so the
  // client gets the client-safe summary and is asked for feedback.
  async shareShortlistToClient({
    workspaceId,
    projectId,
    clientContactId,
    candidateIds,
    message,
  }: {
    workspaceId: string;
    projectId: string;
    clientContactId: string;
    candidateIds: string[];
    message?: string | null;
  }): Promise<ClientOutboundResult & { shared: number }> {
    const schema = getWorkspaceSchemaName(workspaceId);
    const shared: string[] = [];
    const access = await this.clientAccessService.getAccess({
      workspaceId,
      clientContactId,
    });

    // Before anything is marked as shared
    if (!access.canViewShortlists) {
      return {
        sent: false,
        reason:
          'This client contact may not view shortlists. Turn on "can view shortlists" on the contact first.',
        shared: 0,
      };
    }


    for (const candidateId of candidateIds) {
      const updated: Array<{ id: string }> = await this.dataSource.query(
        // Wrapped in a SELECT: a bare UPDATE returns [rows, count], never empty
        `WITH updated AS (
           UPDATE "${schema}"."_candidate"
           SET "sharedAt" = COALESCE("sharedAt", NOW()),
               "clientDecision" = COALESCE("clientDecision", 'PENDING'),
               "updatedAt" = NOW()
           WHERE id = $1 AND "projectId" = $2 AND "deletedAt" IS NULL
           RETURNING id
         ) SELECT id FROM updated`,
        [candidateId, projectId],
      );

      if (updated.length > 0) {
        shared.push(candidateId);
      }
    }

    if (shared.length === 0) {
      return {
        sent: false,
        reason: 'No approved candidates were found on this project',
        shared: 0,
      };
    }

    const result = await this.startClientChat({
      workspaceId,
      projectId,
      clientContactId,
      stage: 'shareShortlist',
      instruction: message ?? null,
    });

    this.clientLaneGuardService.audit({
      workspaceId,
      action: 'SHORTLIST_SHARED',
      clientContactId,
      projectId,
      candidateCount: shared.length,
    });

    return { ...result, shared: shared.length };
  }

  // Client-safe state of one project: shared candidates by decision, the
  // client's requirements, and the last client message. Never the recruiter
  // pipeline or fitment internals.
  async getClientProjectState({
    workspaceId,
    projectId,
    clientContactId,
  }: {
    workspaceId: string;
    projectId: string;
    clientContactId: string;
  }): Promise<{
    projectId: string;
    label: string;
    clientRequirements: string | null;
    clientBrief: string | null;
    sharedByDecision: Record<string, number>;
    sharedCandidates: Array<{
      candidateId: string | null;
      name: string | null;
      decision: string | null;
      feedback: string | null;
    }>;
    lastClientMessageAt: string | null;
    optedOut: boolean;
  } | null> {
    const schema = getWorkspaceSchemaName(workspaceId);

    const projects: Array<{
      id: string;
      name: string | null;
      searchName: string | null;
      clientRequirements: string | null;
      clientBrief: string | null;
    }> = await this.dataSource.query(
      `SELECT p.id, p.name, p."searchName", p."clientRequirements", p."clientBrief"
       FROM "${schema}"."_project" p
       WHERE p.id = $1 AND p."deletedAt" IS NULL
         AND (
           p."primaryClientContactId" = $2
           OR EXISTS (
             SELECT 1 FROM "${schema}"."_clientContact" cc
             WHERE cc.id = $2 AND cc."projectId" = p.id AND cc."deletedAt" IS NULL
           )
         )
       LIMIT 1`,
      [projectId, clientContactId],
    );

    const project = projects[0];

    if (!project) {
      return null;
    }

    const shared: Array<{
      candidateId: string | null;
      name: string | null;
      decision: string | null;
      feedback: string | null;
    }> = await this.dataSource.query(
      `SELECT id AS "candidateId", name, "clientDecision" AS decision, "clientFeedback" AS feedback
       FROM "${schema}"."_candidate"
       WHERE "projectId" = $1 AND "deletedAt" IS NULL
         AND "sharedAt" IS NOT NULL
       ORDER BY "sharedAt" DESC LIMIT 100`,
      [projectId],
    );

    const sharedByDecision: Record<string, number> = {};

    for (const row of shared) {
      const key = row.decision ?? 'PENDING';
      sharedByDecision[key] = (sharedByDecision[key] ?? 0) + 1;
    }

    const lastMessage =
      await this.agentMessageLogService.findLatestForClientContact(
        workspaceId,
        clientContactId,
      );

    return {
      projectId: project.id,
      label:
        project.searchName?.trim() ||
        project.name?.trim() ||
        project.id,
      clientRequirements: project.clientRequirements,
      clientBrief: project.clientBrief,
      sharedByDecision,
      sharedCandidates: shared,
      lastClientMessageAt: lastMessage?.createdAt
        ? new Date(lastMessage.createdAt).toISOString()
        : null,
      optedOut: await this.clientLaneGuardService.isOptedOut({
        workspaceId,
        clientContactId,
      }),
    };
  }

  private async resolveTarget({
    workspaceId,
    clientContactId,
  }: {
    workspaceId: string;
    projectId: string | null;
    clientContactId: string;
  }): Promise<{ userWorkspaceId: string; phoneDigits: string } | null> {
    const schema = getWorkspaceSchemaName(workspaceId);

    const rows: Array<{
      userId: string | null;
      phone: string | null;
    }> = await this.dataSource.query(
      `SELECT cc."userId", person."phonesPrimaryPhoneNumber" AS phone
       FROM "${schema}"."_clientContact" cc
       LEFT JOIN "${schema}".person person ON person.id = cc."personId"
       WHERE cc.id = $1 AND cc."deletedAt" IS NULL LIMIT 1`,
      [clientContactId],
    );

    const row = rows[0];

    if (!row?.userId || !isNonEmpty(row.phone)) {
      return null;
    }

    const userWorkspace = await this.userWorkspaceRepository.findOne({
      where: { userId: row.userId, workspaceId },
    });

    if (!userWorkspace) {
      return null;
    }

    return {
      userWorkspaceId: userWorkspace.id,
      phoneDigits: row.phone.replace(/\D/g, ''),
    };
  }

  private async waitForReply({
    threadId,
    since,
    timeoutMs = REPLY_TIMEOUT_MS,
  }: {
    threadId: string;
    since: Date;
    timeoutMs?: number;
  }): Promise<{ text: string; files: WhatsappReplyFile[] } | null> {
    const deadline = Date.now() + timeoutMs;
    let firstPass = true;

    while (Date.now() < deadline) {
      // The reply can already be persisted when the stream returns, so check
      // before paying the poll interval.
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

      const files = parts
        .filter((part) => part.type.startsWith('tool-'))
        .flatMap((part) => extractImageFilesFromToolOutput(part.toolOutput));

      const streamDone = !isNonEmpty(threadRows[0]?.activeStreamId);

      if ((isNonEmpty(text) || files.length > 0) && streamDone) {
        return { text: text ?? '', files };
      }
    }

    return null;
  }

  private async deliverToClient({
    to,
    workspaceId,
    projectId,
    threadId,
    clientContactId,
    text,
    files,
  }: {
    to: string;
    workspaceId: string;
    projectId: string | null;
    threadId: string | null;
    clientContactId: string;
    text: string;
    files: WhatsappReplyFile[];
  }): Promise<void> {
    const formatted = formatForWhatsapp(text);

    if (isNonEmpty(formatted)) {
      const chunks = await this.whatsappCloudSenderService.sendText(
        to,
        formatted,
      );

      for (const chunk of chunks) {
        await this.agentMessageLogService.log({
          workspaceId,
          direction: 'out',
          recruiterId: null,
          projectId,
          phoneFrom: this.agentDisplayPhone,
          phoneTo: `+${to.replace(/\D/g, '')}`,
          text: chunk.text,
          externalMessageId: chunk.messageId,
          messageObj: { threadId, replyToMessageId: null, routedBy: 'agent' },
          lane: 'client',
          clientContactId,
        });
      }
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
          messageObj: { threadId, replyToMessageId: null, routedBy: 'agent' },
          lane: 'client',
          clientContactId,
        });
      } catch (error) {
        this.logger.warn(
          `Failed to send WhatsApp client file ${file.filename}: ${errorMessage(error)}`,
        );
      }
    }
  }
}
