import { Injectable, Logger } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';

import { DataSource, type ObjectLiteral } from 'typeorm';

import { findPersonIdsByPhone } from 'src/engine/core-modules/arx-chat/utils/find-person-ids-by-phone.util';
import { buildCreatedByFromSystem } from 'src/engine/core-modules/actor/utils/build-created-by-from-system.util';
import { GlobalWorkspaceOrmManager } from 'src/engine/twenty-orm/global-workspace-datasource/global-workspace-orm.manager';
import { buildSystemAuthContext } from 'src/engine/twenty-orm/utils/build-system-auth-context.util';
import { getWorkspaceSchemaName } from 'src/engine/workspace-datasource/utils/get-workspace-schema-name.util';

import {
  AGENT_INBOUND_MESSAGE_TYPE,
  AGENT_MESSAGE_TYPE_PREFIX,
  AGENT_OUTBOUND_MESSAGE_TYPE,
  CLIENT_INBOUND_MESSAGE_TYPE,
  CLIENT_OUTBOUND_MESSAGE_TYPE,
} from 'src/engine/core-modules/whatsapp-agent/constants/agent-chat-message-types.constant';

export type AgentMessageRoute =
  | 'swipe_reply'
  | 'pending_question'
  | 'focus'
  | 'name_match'
  | 'decision'
  | 'desk'
  | 'agent';

export type AgentMessageObj = {
  threadId: string | null;
  replyToMessageId: string | null;
  routedBy: AgentMessageRoute;
  lane?: 'recruiter' | 'client';
  clientContactId?: string | null;
};

export type AgentMessageRow = {
  id: string;
  projectId: string | null;
  createdAt: Date;
  messageObj: AgentMessageObj | null;
};

type ChatMessageRecord = ObjectLiteral & { id: string };

// The recruiter ↔ agent WhatsApp log lives in chatMessage (A1), next to the
// candidate chats, as agent_in / agent_out rows with no candidate.
@Injectable()
export class AgentMessageLogService {
  private readonly logger = new Logger(AgentMessageLogService.name);

  constructor(
    @InjectDataSource()
    private readonly dataSource: DataSource,
    private readonly globalWorkspaceOrmManager: GlobalWorkspaceOrmManager,
  ) {}

  async findRecruiterWorkspaceMemberId(
    workspaceId: string,
    userId: string,
  ): Promise<string | null> {
    const rows: Array<{ id: string }> = await this.dataSource.query(
      `SELECT id FROM "${getWorkspaceSchemaName(workspaceId)}"."workspaceMember"
       WHERE "userId" = $1 AND "deletedAt" IS NULL LIMIT 1`,
      [userId],
    );

    return rows[0]?.id ?? null;
  }

  async findRecruiterFirstName(
    workspaceId: string,
    userId: string,
  ): Promise<string | null> {
    const rows: Array<{ nameFirstName: string | null }> =
      await this.dataSource.query(
        `SELECT "nameFirstName" FROM "${getWorkspaceSchemaName(workspaceId)}"."workspaceMember"
         WHERE "userId" = $1 AND "deletedAt" IS NULL LIMIT 1`,
        [userId],
      );

    const firstName = rows[0]?.nameFirstName?.trim();

    return firstName && firstName.length > 0 ? firstName : null;
  }

  // The binding lives on userWorkspace, which is core (not workspace-scoped),
  // so this reads it directly rather than through the workspace ORM.
  async findUserWorkspace(userWorkspaceId: string): Promise<{
    userId: string;
    whatsappPhoneE164: string | null;
    whatsappStatus: string | null;
  } | null> {
    const rows: Array<{
      userId: string;
      whatsappPhoneE164: string | null;
      whatsappStatus: string | null;
    }> = await this.dataSource.query(
      `SELECT "userId", "whatsappPhoneE164", "whatsappStatus"
       FROM core."userWorkspace"
       WHERE id = $1 AND "deletedAt" IS NULL LIMIT 1`,
      [userWorkspaceId],
    );

    return rows[0] ?? null;
  }

  async existsByExternalMessageId(
    workspaceId: string,
    externalMessageId: string,
  ): Promise<boolean> {
    const rows: Array<{ id: string }> = await this.dataSource.query(
      `SELECT id FROM "${getWorkspaceSchemaName(workspaceId)}"."_chatMessage"
       WHERE "externalMessageId" = $1 AND "typeOfMessage" LIKE '${AGENT_MESSAGE_TYPE_PREFIX}%'
       LIMIT 1`,
      [externalMessageId],
    );

    return rows.length > 0;
  }

  async findOutboundByExternalMessageId(
    workspaceId: string,
    externalMessageId: string,
  ): Promise<AgentMessageRow | null> {
    const rows: AgentMessageRow[] = await this.dataSource.query(
      `SELECT id, "projectId", "createdAt", "messageObj"
       FROM "${getWorkspaceSchemaName(workspaceId)}"."_chatMessage"
       WHERE "externalMessageId" = $1 AND "typeOfMessage" = $2 AND "deletedAt" IS NULL
       LIMIT 1`,
      [externalMessageId, AGENT_OUTBOUND_MESSAGE_TYPE],
    );

    return rows[0] ?? null;
  }

  // A resumed turn and a queued turn can both deliver the same reply. The
  // outbound log is the record of what the recruiter already saw, so the same
  // text on the same thread inside the window is a duplicate.
  async hasRecentOutboundText({
    workspaceId,
    threadId,
    text,
    withinSeconds = 60,
  }: {
    workspaceId: string;
    threadId: string | null;
    text: string;
    withinSeconds?: number;
  }): Promise<boolean> {
    if (!threadId || !text.trim()) {
      return false;
    }

    const rows: Array<{ id: string }> = await this.dataSource.query(
      `SELECT id FROM "${getWorkspaceSchemaName(workspaceId)}"."_chatMessage"
       WHERE "typeOfMessage" = $1
         AND "message" = $2
         AND "messageObj"->>'threadId' = $3
         AND "createdAt" > now() - ($4 || ' seconds')::interval
         AND "deletedAt" IS NULL
       LIMIT 1`,
      [AGENT_OUTBOUND_MESSAGE_TYPE, text, threadId, String(withinSeconds)],
    );

    return rows.length > 0;
  }

  async findLatestForRecruiter(
    workspaceId: string,
    recruiterId: string,
  ): Promise<AgentMessageRow | null> {
    const rows: AgentMessageRow[] = await this.dataSource.query(
      `SELECT id, "projectId", "createdAt", "messageObj"
       FROM "${getWorkspaceSchemaName(workspaceId)}"."_chatMessage"
       WHERE "recruiterId" = $1 AND "typeOfMessage" IN ($2, $3) AND "deletedAt" IS NULL
       ORDER BY "createdAt" DESC LIMIT 1`,
      [recruiterId, AGENT_INBOUND_MESSAGE_TYPE, AGENT_OUTBOUND_MESSAGE_TYPE],
    );

    return rows[0] ?? null;
  }

  async findLatestForClientContact(
    workspaceId: string,
    clientContactId: string,
  ): Promise<AgentMessageRow | null> {
    const rows: AgentMessageRow[] = await this.dataSource.query(
      `SELECT id, "projectId", "createdAt", "messageObj"
       FROM "${getWorkspaceSchemaName(workspaceId)}"."_chatMessage"
       WHERE "clientContactId" = $1 AND "typeOfMessage" IN ($2, $3) AND "deletedAt" IS NULL
       ORDER BY "createdAt" DESC LIMIT 1`,
      [
        clientContactId,
        CLIENT_INBOUND_MESSAGE_TYPE,
        CLIENT_OUTBOUND_MESSAGE_TYPE,
      ],
    );

    return rows[0] ?? null;
  }

  async findOutboundClientByExternalMessageId(
    workspaceId: string,
    externalMessageId: string,
  ): Promise<AgentMessageRow | null> {
    const rows: AgentMessageRow[] = await this.dataSource.query(
      `SELECT id, "projectId", "createdAt", "messageObj"
       FROM "${getWorkspaceSchemaName(workspaceId)}"."_chatMessage"
       WHERE "externalMessageId" = $1 AND "typeOfMessage" = $2 AND "deletedAt" IS NULL
       LIMIT 1`,
      [externalMessageId, CLIENT_OUTBOUND_MESSAGE_TYPE],
    );

    return rows[0] ?? null;
  }

  // Resolves the client contact for a phone number in one workspace. The
  // contact row is the role record; the phone lives on the Person.
  async findClientContactByPhone(
    workspaceId: string,
    phoneE164: string,
  ): Promise<{
    id: string;
    personId: string;
    companyId: string | null;
    workspaceMemberId: string | null;
    userId: string | null;
  } | null> {
    const schema = `"${getWorkspaceSchemaName(workspaceId)}"`;
    const personIds = await findPersonIdsByPhone({
      runQuery: (sql, parameters) => this.dataSource.query(sql, parameters),
      schema,
      phone: phoneE164,
    });

    if (personIds.length === 0) {
      return null;
    }

    const rows: Array<{
      id: string;
      personId: string;
      companyId: string | null;
      workspaceMemberId: string | null;
      userId: string | null;
    }> = await this.dataSource.query(
      `SELECT cc."id", cc."personId", cc."companyId", cc."workspaceMemberId", cc."userId"
       FROM ${schema}."_clientContact" cc
       WHERE cc."deletedAt" IS NULL
         AND cc."personId" = ANY($1::uuid[])
       ORDER BY cc."createdAt" ASC LIMIT 1`,
      [personIds],
    );

    return rows[0] ?? null;
  }

  async log({
    workspaceId,
    direction,
    recruiterId,
    projectId,
    phoneFrom,
    phoneTo,
    text,
    externalMessageId,
    messageObj,
    lane = 'recruiter',
    clientContactId = null,
  }: {
    workspaceId: string;
    direction: 'in' | 'out';
    recruiterId: string | null;
    projectId: string | null;
    phoneFrom: string;
    phoneTo: string;
    text: string;
    externalMessageId: string | null;
    messageObj: AgentMessageObj;
    lane?: 'recruiter' | 'client';
    clientContactId?: string | null;
  }): Promise<string | null> {
    try {
      return await this.globalWorkspaceOrmManager.executeInWorkspaceContext(
        async () => {
          const repository =
            await this.globalWorkspaceOrmManager.getRepository<ChatMessageRecord>(
              workspaceId,
              'chatMessage',
              { shouldBypassPermissionChecks: true },
            );
          const systemActor = buildCreatedByFromSystem();
          const isClientLane = lane === 'client';
          // Plain object, not repository.create(): create() drops the
          // composite createdBy
          const saved = await repository.save({
            name: `WhatsApp ${isClientLane ? 'client' : 'agent'} ${direction}`,
            createdBy: systemActor,
            updatedBy: systemActor,
            message: text,
            messageObj: { ...messageObj, lane, clientContactId },
            phoneFrom,
            phoneTo,
            typeOfMessage: isClientLane
              ? direction === 'in'
                ? CLIENT_INBOUND_MESSAGE_TYPE
                : CLIENT_OUTBOUND_MESSAGE_TYPE
              : direction === 'in'
                ? AGENT_INBOUND_MESSAGE_TYPE
                : AGENT_OUTBOUND_MESSAGE_TYPE,
            externalMessageId,
            whatsappDeliveryStatus: direction === 'in' ? 'received' : 'sent',
            whatsappProvider: 'whatsapp-official',
            recruiterId,
            projectId,
            ...(isClientLane ? { clientContactId } : {}),
          });

          return (saved as ChatMessageRecord).id;
        },
        buildSystemAuthContext(workspaceId),
      );
    } catch (error) {
      // A missing log row must not stop the reply
      this.logger.error(
        `Failed to log WhatsApp agent ${direction} message: ${error instanceof Error ? error.message : String(error)}`,
      );

      return null;
    }
  }

  async setProject({
    workspaceId,
    messageId,
    projectId,
    messageObj,
  }: {
    workspaceId: string;
    messageId: string;
    projectId: string | null;
    messageObj: AgentMessageObj;
  }): Promise<void> {
    await this.dataSource.query(
      `UPDATE "${getWorkspaceSchemaName(workspaceId)}"."_chatMessage"
       SET "projectId" = $2, "messageObj" = $3 WHERE id = $1`,
      [messageId, projectId, JSON.stringify(messageObj)],
    );
  }

  // Status webhooks name only the recipient, so every workspace that phone is
  // bound to is checked; the message ID matches in exactly one
  async updateDeliveryStatus({
    workspaceIds,
    externalMessageId,
    status,
  }: {
    workspaceIds: string[];
    externalMessageId: string;
    status: string;
  }): Promise<boolean> {
    for (const workspaceId of workspaceIds) {
      const result: [unknown[], number] = await this.dataSource.query(
        `UPDATE "${getWorkspaceSchemaName(workspaceId)}"."_chatMessage"
         SET "whatsappDeliveryStatus" = $2
         WHERE "externalMessageId" = $1 AND "typeOfMessage" = $3`,
        [externalMessageId, status, AGENT_OUTBOUND_MESSAGE_TYPE],
      );

      if (Array.isArray(result) && result[1] > 0) {
        return true;
      }
    }

    return false;
  }
}
