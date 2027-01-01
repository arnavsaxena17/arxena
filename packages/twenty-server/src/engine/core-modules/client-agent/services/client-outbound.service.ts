import { Injectable, Logger } from '@nestjs/common';
import { InjectDataSource, InjectRepository } from '@nestjs/typeorm';

import { randomUUID } from 'crypto';
import { DataSource, In, Repository } from 'typeorm';

import { FileFolder } from 'twenty-shared/types';

import { clientProjectScopeSql } from 'src/engine/core-modules/client-agent/utils/client-project-scope.util';
import { samePersonClientContactIdsSql } from 'src/engine/core-modules/client-agent/utils/same-person-client-contact-ids.util';
import { ClientAgentRouterService } from 'src/engine/core-modules/client-agent/client-agent-router.service';
import { isChatSimulationEnabled } from 'src/engine/core-modules/arx-chat/utils/chat-simulation.util';
import { getChatSimulationPhone } from 'src/engine/core-modules/whatsapp-agent/whatsapp-simulation-context';
import {
  withLockedWorkspaceRecords,
  withWorkspaceRepository,
} from 'src/engine/core-modules/arx-chat/utils/workspace-repository.util';
import { ClientAccessService } from 'src/engine/core-modules/client-agent/services/client-access.service';
import { ClientLaneGuardService } from 'src/engine/core-modules/client-agent/services/client-lane-guard.service';
import { ClientReplyService } from 'src/engine/core-modules/client-agent/services/client-reply.service';
import { type ClientReply } from 'src/engine/core-modules/client-agent/utils/read-client-reply.util';
import { ClientPromptService } from 'src/engine/core-modules/client-agent/services/client-prompt.service';
import {
  buildChaserMessage,
  CHASER_WRITING_RULES,
} from 'src/engine/core-modules/arx-chat/services/whatsapp-api/facebook-whatsapp/chaser-message.util';
import {
  FILE_WINDOW_CLOSED_REASON,
  isReplyWindowOpen,
  TEMPLATE_NOT_SENT_REASON,
} from 'src/engine/core-modules/whatsapp-agent/utils/reply-window.util';
import { FileService } from 'src/engine/core-modules/file/services/file.service';
import { UserWorkspaceEntity } from 'src/engine/core-modules/user-workspace/user-workspace.entity';
import { AgentMessageLogService } from 'src/engine/core-modules/whatsapp-agent/agent-message-log.service';
import { WhatsappCloudSenderService } from 'src/engine/core-modules/whatsapp-agent/whatsapp-cloud-sender.service';
import {
  errorMessage,
  formatForWhatsapp,
  isNonEmpty,
  type WhatsappReplyFile,
} from 'src/engine/core-modules/whatsapp-agent/utils/whatsapp-agent-reply.util';
import { type WhatsappLeadEntity } from 'src/engine/core-modules/whatsapp-agent/entities/whatsapp-lead.entity';
import { WhatsappLeadIntakeService } from 'src/engine/core-modules/whatsapp-agent/whatsapp-lead-intake.service';
import { WorkspaceEntity } from 'src/engine/core-modules/workspace/workspace.entity';
import { AgentChatStreamingService } from 'src/engine/metadata-modules/ai/ai-chat/services/agent-chat-streaming.service';
import { AiModelRegistryService } from 'src/engine/metadata-modules/ai/ai-models/services/ai-model-registry.service';
import { redactCompanyNames } from 'src/engine/core-modules/client-agent/utils/redact-company-names.util';
import { toPhoneDigits } from 'src/engine/core-modules/client-agent/utils/to-phone-digits.util';
import { toSentFilename } from 'src/engine/core-modules/client-agent/utils/to-sent-filename.util';
import { GlobalWorkspaceOrmManager } from 'src/engine/twenty-orm/global-workspace-datasource/global-workspace-orm.manager';
import { getWorkspaceSchemaName } from 'src/engine/workspace-datasource/utils/get-workspace-schema-name.util';

const REPLY_TIMEOUT_MS = 240_000;
const POLL_INTERVAL_MS = 2_000;

const UNREACHABLE_REASON =
  'The client chat cannot write to this contact: they have no phone number on record, or have neither a login nor a WhatsApp conversation with us';

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

type SharedCandidateRecord = {
  id: string;
  name: string | null;
  projectId: string | null;
  sharedAt: Date | null;
  clientDecision: string | null;
};

export type ClientOutboundTarget = {
  workspaceId: string;
  projectId: string | null;
  clientContactId: string;
};

// threadId is null for a client without a login, whose chat is the intake one
export type ClientOutboundResult =
  | { sent: true; threadId: string | null; text: string }
  | { sent: false; reason: string };

type ResolvedTarget = { phoneDigits: string; firstName: string | null } & (
  | { kind: 'login'; userWorkspaceId: string; isWindowOpen: boolean }
  | { kind: 'lead'; lead: WhatsappLeadEntity }
);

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
    private readonly whatsappLeadIntakeService: WhatsappLeadIntakeService,
    private readonly globalWorkspaceOrmManager: GlobalWorkspaceOrmManager,
    private readonly clientReplyService: ClientReplyService,
  ) {}

  // Has the client chat write to the client: a question, a chaser, a
  // shortlist. Candidates named here become visible to the client, and stay
  // so only if the message went out.
  async messageClient({
    workspaceId,
    projectId,
    clientContactId,
    instruction,
    candidateIds = [],
  }: {
    workspaceId: string;
    projectId: string | null;
    clientContactId: string;
    instruction: string;
    candidateIds?: string[];
  }): Promise<ClientOutboundResult & { shared: number }> {
    if (candidateIds.length === 0) {
      return {
        ...(await this.sendThroughClientChat({
          workspaceId,
          projectId,
          clientContactId,
          instruction,
        })),
        shared: 0,
      };
    }

    const access = await this.clientAccessService.getAccess({
      workspaceId,
      clientContactId,
    });

    if (!access.canViewShortlists) {
      return {
        sent: false,
        reason:
          "This client contact may not view shortlists. Set canViewShortlists to true in the contact's Other fields first, keeping its other keys.",
        shared: 0,
      };
    }

    const candidates = await this.markShared(
      workspaceId,
      projectId,
      candidateIds,
    );

    if (candidates.length === 0) {
      return {
        sent: false,
        reason: 'None of these candidates are on this project',
        shared: 0,
      };
    }

    const newlySharedIds = candidates
      .filter((candidate) => candidate.isNewlyShared)
      .map((candidate) => candidate.id);
    let result: ClientOutboundResult;

    try {
      result = await this.sendThroughClientChat({
        workspaceId,
        projectId,
        clientContactId,
        instruction: `${instruction}\nThis message is about: ${candidates.map(({ id, name }) => `${name ?? 'unnamed'} (candidateId: ${id})`).join('; ')}`,
      });
    } catch (error) {
      await this.unmarkShared(workspaceId, newlySharedIds);

      throw error;
    }

    if (!result.sent) {
      await this.unmarkShared(workspaceId, newlySharedIds);

      return { ...result, shared: 0 };
    }

    this.clientLaneGuardService.audit({
      workspaceId,
      action: 'SHORTLIST_SHARED',
      clientContactId,
      projectId: projectId ?? undefined,
      candidateCount: candidates.length,
    });

    return { ...result, shared: candidates.length };
  }

  // The client chat reads candidates through the same tools the client's own
  // messages use, which only show shared ones, so they are marked first
  private async markShared(
    workspaceId: string,
    projectId: string | null,
    candidateIds: string[],
  ): Promise<
    Array<{ id: string; name: string | null; isNewlyShared: boolean }>
  > {
    if (!projectId) {
      return [];
    }

    // Locked so that of two messages sharing a candidate at once, only one
    // counts it as newly shared and may take it back
    return withLockedWorkspaceRecords<
      SharedCandidateRecord,
      Array<{ id: string; name: string | null; isNewlyShared: boolean }>
    >(this.candidatesOf(workspaceId), async ({ findAndLock, update }) => {
      const candidates = await findAndLock({
        where: { id: In(candidateIds), projectId },
      });

      const newlyShared = candidates.filter(({ sharedAt }) => !sharedAt);
      const sharedUndecided = candidates.filter(
        ({ sharedAt, clientDecision }) => sharedAt && !clientDecision,
      );

      await update(
        newlyShared.map(({ id }) => id),
        {
          sharedAt: new Date(),
          clientDecision: () => `COALESCE("clientDecision", 'PENDING')`,
        },
      );
      await update(
        sharedUndecided.map(({ id }) => id),
        { clientDecision: 'PENDING' },
      );

      return candidates.map(({ id, name, sharedAt }) => ({
        id,
        name,
        isNewlyShared: !sharedAt,
      }));
    });
  }

  private async unmarkShared(
    workspaceId: string,
    candidateIds: string[],
  ): Promise<void> {
    if (candidateIds.length === 0) {
      return;
    }

    await withWorkspaceRepository<SharedCandidateRecord, unknown>(
      this.candidatesOf(workspaceId),
      (repository) =>
        repository.update(candidateIds, {
          sharedAt: null,
          // A decision the client already gave stays
          clientDecision: () =>
            `CASE WHEN "clientDecision" = 'PENDING' THEN NULL ELSE "clientDecision" END`,
        }),
    );
  }

  private candidatesOf(workspaceId: string) {
    return {
      globalWorkspaceOrmManager: this.globalWorkspaceOrmManager,
      workspaceId,
      objectName: 'candidate',
    };
  }

  private async sendThroughClientChat({
    workspaceId,
    projectId,
    clientContactId,
    instruction,
  }: {
    workspaceId: string;
    projectId: string | null;
    clientContactId: string;
    instruction: string;
  }): Promise<ClientOutboundResult> {
    const target = await this.resolveTarget({
      workspaceId,
      projectId,
      clientContactId,
    });

    if (!target) {
      return {
        sent: false,
        reason: UNREACHABLE_REASON,
      };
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

    if (target.kind === 'lead') {
      return this.sendThroughIntakeChat({
        lead: target.lead,
        firstName: target.firstName,
        workspaceId,
        projectId,
        clientContactId,
        instruction,
      });
    }

    const prompt = await this.clientPromptService.buildClientChatPrompt({
      workspaceId,
      projectId,
      clientContactId,
      instruction: target.isWindowOpen
        ? instruction
        : `${instruction}\n\n${CHASER_WRITING_RULES}`,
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

    if (reply.files.length === 0 && reply.text.includes('#DONTRESPOND#')) {
      return { sent: false, reason: 'The client chat chose not to write' };
    }

    // The client wrote meanwhile, and their turn already sent this reply
    if (!(await this.clientReplyService.claim(reply.messageId))) {
      return { sent: true, threadId: route.threadId, text: reply.text };
    }

    const text = await this.clientReplyService.improve({
      workspace,
      phoneE164: `+${target.phoneDigits}`,
      reply,
      systemPrompt: prompt,
      instruction,
    });

    if (!target.isWindowOpen) {
      return this.sendInsideTemplate({
        target,
        workspaceId,
        projectId,
        clientContactId,
        threadId: route.threadId,
        message: text,
      });
    }

    const isDelivered = await this.deliverToClient({
      to: target.phoneDigits,
      workspaceId,
      projectId,
      threadId: route.threadId,
      clientContactId,
      text,
      files: reply.files,
    });

    if (!isDelivered) {
      return {
        sent: false,
        reason:
          'WhatsApp did not accept the message; the client may need to write to us first',
      };
    }

    this.clientLaneGuardService.audit({
      workspaceId,
      action: 'STAGE_STARTED',
      clientContactId,
      projectId: projectId ?? undefined,
    });

    return { sent: true, threadId: route.threadId, text };
  }

  // Past 24 hours only an approved template reaches the client, so the reply
  // goes out inside the chaser one
  private async sendInsideTemplate({
    target,
    workspaceId,
    projectId,
    clientContactId,
    threadId,
    message,
  }: {
    target: Pick<ResolvedTarget, 'phoneDigits' | 'firstName'>;
    workspaceId: string;
    projectId: string | null;
    clientContactId: string;
    threadId: string;
    message: string;
  }): Promise<ClientOutboundResult> {
    const chaser = buildChaserMessage({
      audience: 'client',
      firstName: target.firstName,
      role: await this.findRole(workspaceId, projectId),
      message: formatForWhatsapp(message),
    });
    const sent = await this.whatsappCloudSenderService.sendTemplate({
      to: target.phoneDigits,
      ...chaser,
    });

    if (!sent) {
      return { sent: false, reason: TEMPLATE_NOT_SENT_REASON };
    }

    await this.agentMessageLogService.log({
      workspaceId,
      direction: 'out',
      recruiterId: null,
      projectId,
      phoneFrom: this.agentDisplayPhone,
      phoneTo: `+${target.phoneDigits}`,
      text: chaser.text,
      externalMessageId: sent.messageId,
      messageObj: { threadId, replyToMessageId: null, routedBy: 'agent' },
      lane: 'client',
      clientContactId,
    });
    this.clientLaneGuardService.audit({
      workspaceId,
      action: 'STAGE_STARTED',
      clientContactId,
      projectId: projectId ?? undefined,
    });

    return { sent: true, threadId, text: chaser.text };
  }

  private async findRole(
    workspaceId: string,
    projectId: string | null,
  ): Promise<string | null> {
    if (!projectId) {
      return null;
    }

    const rows: Array<{ role: string | null }> = await this.dataSource.query(
      `SELECT COALESCE(NULLIF("searchName", ''), name) AS role
       FROM "${getWorkspaceSchemaName(workspaceId)}"."_project"
       WHERE id = $1 AND "deletedAt" IS NULL LIMIT 1`,
      [projectId],
    );

    return rows[0]?.role ?? null;
  }

  // A client who came in over WhatsApp has no login, and so no agent thread.
  // Intake holds their conversation and answers their replies.
  private async sendThroughIntakeChat({
    lead,
    firstName,
    workspaceId,
    projectId,
    clientContactId,
    instruction,
  }: {
    lead: WhatsappLeadEntity;
    firstName: string | null;
    workspaceId: string;
    projectId: string | null;
    clientContactId: string;
    instruction: string;
  }): Promise<ClientOutboundResult> {
    const { hiddenCompanyNames } = await this.clientAccessService.getAccess({
      workspaceId,
      clientContactId,
    });
    const result = await this.whatsappLeadIntakeService.writeToLead({
      lead,
      workspaceId,
      projectId,
      clientContactId,
      instruction: redactCompanyNames(instruction.trim(), hiddenCompanyNames),
      firstName,
      role: await this.findRole(workspaceId, projectId),
    });

    if (!result.sent) {
      return result;
    }

    this.clientLaneGuardService.audit({
      workspaceId,
      action: 'STAGE_STARTED',
      clientContactId,
      projectId: projectId ?? undefined,
    });

    return { ...result, threadId: null };
  }

  // Sends a file to the client on WhatsApp through the client lane: a chat
  // upload, or one saved on a record, such as a candidate's CV.
  async sendClientFile({
    workspaceId,
    projectId,
    clientContactId,
    fileId,
    fileName,
    caption,
  }: {
    workspaceId: string;
    projectId: string | null;
    clientContactId: string;
    fileId: string;
    fileName?: string | null;
    caption?: string | null;
  }): Promise<ClientOutboundResult> {
    const target = await this.resolveTarget({
      workspaceId,
      projectId,
      clientContactId,
    });

    if (!target) {
      return {
        sent: false,
        reason: UNREACHABLE_REASON,
      };
    }

    if (
      await this.clientLaneGuardService.isOptedOut({
        workspaceId,
        clientContactId,
      })
    ) {
      return { sent: false, reason: 'Client has opted out of WhatsApp' };
    }

    const file =
      (await this.fileService.getFileContentById({
        fileId,
        workspaceId,
        fileFolder: FileFolder.AgentChat,
      })) ??
      (await this.fileService.getFileContentById({
        fileId,
        workspaceId,
        fileFolder: FileFolder.FilesField,
      }));

    if (!file) {
      return { sent: false, reason: 'File not found' };
    }

    const kind = file.mimeType.startsWith('image/') ? 'image' : 'document';
    const filename = toSentFilename(fileName, file.mimeType);
    const send = () =>
      this.whatsappCloudSenderService.sendMedia({
        to: target.phoneDigits,
        kind,
        buffer: file.buffer,
        filename,
        mimeType: file.mimeType,
        caption: caption ?? undefined,
      });

    if (target.kind === 'lead') {
      const result = await this.whatsappLeadIntakeService.sendFileToLead({
        lead: target.lead,
        description: [`[${kind}: ${filename}]`, caption]
          .filter(isNonEmpty)
          .join('\n'),
        send,
      });

      return result.sent
        ? { sent: true, threadId: null, text: caption ?? '' }
        : result;
    }

    if (!target.isWindowOpen) {
      return { sent: false, reason: FILE_WINDOW_CLOSED_REASON };
    }

    const sent = await send();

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
         AND ${clientProjectScopeSql(schema, '$2')}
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
      label: project.searchName?.trim() || project.name?.trim() || project.id,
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
  }): Promise<ResolvedTarget | null> {
    const schema = getWorkspaceSchemaName(workspaceId);

    const rows: Array<{
      userId: string | null;
      phone: string | null;
      callingCode: string | null;
      firstName: string | null;
    }> = await this.dataSource.query(
      // A row the recruiter added for another project may not carry the login
      `SELECT (SELECT login."userId" FROM "${schema}"."_clientContact" login
               WHERE login.id IN ${samePersonClientContactIdsSql(schema, '$1')}
                 AND login."userId" <> ''
               ORDER BY login."createdAt" LIMIT 1) AS "userId",
              person."phonesPrimaryPhoneNumber" AS phone,
              person."phonesPrimaryPhoneCallingCode" AS "callingCode",
              person."nameFirstName" AS "firstName"
       FROM "${schema}"."_clientContact" cc
       LEFT JOIN "${schema}".person person
         ON person.id = cc."personId" AND person."deletedAt" IS NULL
       WHERE cc.id = $1 AND cc."deletedAt" IS NULL LIMIT 1`,
      [clientContactId],
    );

    const row = rows[0];
    const phoneDigits = row ? toPhoneDigits(row.phone, row.callingCode) : null;

    if (!phoneDigits) {
      return null;
    }

    const userWorkspace = isNonEmpty(row.userId)
      ? await this.userWorkspaceRepository.findOne({
          where: { userId: row.userId, workspaceId },
        })
      : null;

    if (userWorkspace) {
      return {
        kind: 'login',
        userWorkspaceId: userWorkspace.id,
        phoneDigits,
        firstName: row.firstName,
        // The lab does not record when a simulated client last wrote
        isWindowOpen:
          isChatSimulationEnabled() ||
          isReplyWindowOpen(userWorkspace.whatsappLastInboundAt),
      };
    }

    const lead = await this.whatsappLeadIntakeService.findIntakeLead({
      workspaceId,
      phoneE164: `+${phoneDigits}`,
    });

    return lead
      ? { kind: 'lead', lead, phoneDigits, firstName: row.firstName }
      : null;
  }

  private async waitForReply({
    threadId,
    since,
    timeoutMs = REPLY_TIMEOUT_MS,
  }: {
    threadId: string;
    since: Date;
    timeoutMs?: number;
  }): Promise<ClientReply | null> {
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

      const reply = await this.clientReplyService.read(assistantRows[0].id);
      const streamDone = !isNonEmpty(threadRows[0]?.activeStreamId);

      if ((isNonEmpty(reply.text) || reply.files.length > 0) && streamDone) {
        return reply;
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
  }): Promise<boolean> {
    const formatted = formatForWhatsapp(text);
    let isDelivered = false;

    if (isNonEmpty(formatted)) {
      const chunks = await this.whatsappCloudSenderService.sendText(
        to,
        formatted,
      );

      isDelivered = chunks.length > 0;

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

        isDelivered = true;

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

    return isDelivered;
  }
}
