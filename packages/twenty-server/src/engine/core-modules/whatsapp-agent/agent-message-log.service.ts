import { Injectable, Logger } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';

import { DataSource, type ObjectLiteral, type UpdateResult } from 'typeorm';

import { samePersonClientContactIdsSql } from 'src/engine/core-modules/client-agent/utils/same-person-client-contact-ids.util';
import { findPersonIdsByPhone } from 'src/engine/core-modules/arx-chat/utils/find-person-ids-by-phone.util';
import { withWorkspaceRepository } from 'src/engine/core-modules/arx-chat/utils/workspace-repository.util';
import { buildCreatedByFromSystem } from 'src/engine/core-modules/actor/utils/build-created-by-from-system.util';
import { GlobalWorkspaceOrmManager } from 'src/engine/twenty-orm/global-workspace-datasource/global-workspace-orm.manager';
import { buildSystemAuthContext } from 'src/engine/twenty-orm/utils/build-system-auth-context.util';
import { getWorkspaceSchemaName } from 'src/engine/workspace-datasource/utils/get-workspace-schema-name.util';

import {
  AGENT_INBOUND_MESSAGE_TYPE,
  AGENT_MESSAGE_TYPE_PREFIX,
  AGENT_OUTBOUND_MESSAGE_TYPE,
  CLIENT_INBOUND_MESSAGE_TYPE,
  CLIENT_MESSAGE_TYPE_PREFIX,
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
  // The intake transcript row this was moved from
  leadMessageId?: string;
};

export type AgentMessageRow = {
  id: string;
  projectId: string | null;
  createdAt: Date;
  messageObj: AgentMessageObj | null;
};

type ChatMessageRecord = ObjectLiteral & { id: string };

type LoggedMessageRecord = {
  id: string;
  projectId: string | null;
  messageObj: AgentMessageObj | null;
  externalMessageId: string | null;
  typeOfMessage: string | null;
  whatsappDeliveryStatus: string | null;
};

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
       WHERE "externalMessageId" = $1
         AND ("typeOfMessage" LIKE '${AGENT_MESSAGE_TYPE_PREFIX}%'
           OR "typeOfMessage" LIKE '${CLIENT_MESSAGE_TYPE_PREFIX}%')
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
    const schema = getWorkspaceSchemaName(workspaceId);
    const rows: AgentMessageRow[] = await this.dataSource.query(
      `SELECT id, "projectId", "createdAt", "messageObj"
       FROM "${schema}"."_chatMessage"
       WHERE "clientContactId" IN ${samePersonClientContactIdsSql(schema, '$1')} AND "typeOfMessage" IN ($2, $3) AND "deletedAt" IS NULL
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
       ORDER BY (COALESCE(cc."userId", '') <> '') DESC, cc."createdAt" ASC LIMIT 1`,
      [personIds],
    );

    return rows[0] ?? null;
  }

  // The contact and project of the latest role this number sent
  async findLatestClientRole(
    workspaceId: string,
    phoneE164: string,
  ): Promise<{ clientContactId: string; projectId: string } | null> {
    const schema = getWorkspaceSchemaName(workspaceId);
    const personIds = await findPersonIdsByPhone({
      runQuery: (sql, parameters) => this.dataSource.query(sql, parameters),
      schema: `"${schema}"`,
      phone: phoneE164,
    });

    if (personIds.length === 0) {
      return null;
    }

    const rows: Array<{ clientContactId: string; projectId: string }> =
      await this.dataSource.query(
        `SELECT contact.id AS "clientContactId", project.id AS "projectId"
         FROM "${schema}"."_clientContact" contact
         JOIN "${schema}"."_project" project ON project.id = contact."projectId"
         WHERE contact."personId" = ANY($1::uuid[])
           AND contact."deletedAt" IS NULL AND project."deletedAt" IS NULL
         ORDER BY project."createdAt" DESC LIMIT 1`,
        [personIds],
      );

    return rows[0] ?? null;
  }

  // The chat with this number, newest first. Only live records count, so
  // deleting the messages, the contact or the person clears the bot's memory
  async findClientMessages(
    workspaceId: string,
    phoneE164: string,
    limit: number,
  ): Promise<{ direction: 'in' | 'out'; body: string; createdAt: Date }[]> {
    const schema = getWorkspaceSchemaName(workspaceId);
    const personIds = await findPersonIdsByPhone({
      runQuery: (sql, parameters) => this.dataSource.query(sql, parameters),
      schema: `"${schema}"`,
      phone: phoneE164,
    });

    if (personIds.length === 0) {
      return [];
    }

    return this.dataSource.query(
      `SELECT CASE WHEN chat."typeOfMessage" = $2 THEN 'in' ELSE 'out' END AS direction,
              chat.message AS body, chat."createdAt"
       FROM "${schema}"."_chatMessage" chat
       JOIN "${schema}"."_clientContact" contact ON contact.id = chat."clientContactId"
       WHERE contact."personId" = ANY($1::uuid[])
         AND contact."deletedAt" IS NULL AND chat."deletedAt" IS NULL
         AND chat."typeOfMessage" IN ($2, $3)
         AND COALESCE(chat.message, '') <> ''
       ORDER BY chat."createdAt" DESC LIMIT $4`,
      [
        personIds,
        CLIENT_INBOUND_MESSAGE_TYPE,
        CLIENT_OUTBOUND_MESSAGE_TYPE,
        limit,
      ],
    );
  }

  // Deleted rows count: WhatsApp's 24 hours run from when the client wrote
  async findLastClientInboundAt(
    workspaceId: string,
    phoneE164: string,
  ): Promise<Date | null> {
    const rows: Array<{ createdAt: Date }> = await this.dataSource.query(
      `SELECT "createdAt"
       FROM "${getWorkspaceSchemaName(workspaceId)}"."_chatMessage"
       WHERE "phoneFrom" = $1 AND "typeOfMessage" = $2
       ORDER BY "createdAt" DESC LIMIT 1`,
      [phoneE164, CLIENT_INBOUND_MESSAGE_TYPE],
    );

    return rows[0]?.createdAt ?? null;
  }

  // Which intake messages already have a chatMessage, when removing them from
  // intake failed. Deleted rows count, so a removed message does not come back
  async findCopiedLeadMessageIds(
    workspaceId: string,
    leadMessageIds: string[],
  ): Promise<Set<string>> {
    const rows: Array<{ leadMessageId: string }> = await this.dataSource.query(
      `SELECT "messageObj"->>'leadMessageId' AS "leadMessageId"
       FROM "${getWorkspaceSchemaName(workspaceId)}"."_chatMessage"
       WHERE "messageObj"->>'leadMessageId' = ANY($1::text[])`,
      [leadMessageIds],
    );

    return new Set(rows.map(({ leadMessageId }) => leadMessageId));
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
    createdAt,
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
    // When it was sent, for a message moved here later
    createdAt?: Date;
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
            ...(createdAt ? { createdAt } : {}),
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
    await withWorkspaceRepository<LoggedMessageRecord, unknown>(
      this.chatMessagesOf(workspaceId),
      (repository) => repository.update(messageId, { projectId, messageObj }),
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
      const { affected } = await withWorkspaceRepository<
        LoggedMessageRecord,
        UpdateResult
      >(this.chatMessagesOf(workspaceId), (repository) =>
        repository.update(
          { externalMessageId, typeOfMessage: AGENT_OUTBOUND_MESSAGE_TYPE },
          { whatsappDeliveryStatus: status },
        ),
      );

      if ((affected ?? 0) > 0) {
        return true;
      }
    }

    return false;
  }

  private chatMessagesOf(workspaceId: string) {
    return {
      globalWorkspaceOrmManager: this.globalWorkspaceOrmManager,
      workspaceId,
      objectName: 'chatMessage',
    };
  }
}
