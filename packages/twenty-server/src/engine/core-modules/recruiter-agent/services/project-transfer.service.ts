import { Injectable, NotFoundException } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';

import { isDefined } from 'twenty-shared/utils';
import { DataSource, In, IsNull } from 'typeorm';

import {
  type OutreachEphemeralPerson,
  OutreachPeopleCacheService,
} from 'src/engine/core-modules/outreach-command/services/outreach-people-cache.service';
import { SourcingBudgetService } from 'src/engine/core-modules/outreach-command/services/sourcing-budget.service';
import { SourcingLedgerService } from 'src/engine/core-modules/outreach-command/services/sourcing-ledger.service';
import { type SourcingLedgerEvent } from 'src/engine/core-modules/outreach-command/utils/sourcing-ledger.util';
import { AgentMessagePartEntity } from 'src/engine/metadata-modules/ai/ai-agent-execution/entities/agent-message-part.entity';
import {
  AgentMessageEntity,
  AgentMessageStatus,
} from 'src/engine/metadata-modules/ai/ai-agent-execution/entities/agent-message.entity';
import { AgentTurnEntity } from 'src/engine/metadata-modules/ai/ai-agent-execution/entities/agent-turn.entity';
import { AgentChatThreadEntity } from 'src/engine/metadata-modules/ai/ai-chat/entities/agent-chat-thread.entity';
import { AgentChatService } from 'src/engine/metadata-modules/ai/ai-chat/services/agent-chat.service';
import { getWorkspaceSchemaName } from 'src/engine/workspace-datasource/utils/get-workspace-schema-name.util';

type TransferScope = {
  workspaceId: string;
  userWorkspaceId: string;
  projectId: string;
};

type TransferMessage = Pick<
  AgentMessageEntity,
  'id' | 'turnId' | 'role' | 'processedAt' | 'createdAt'
> & { parts: AgentMessagePartEntity[] };

export type ProjectTransferData = {
  people?: OutreachEphemeralPerson[];
  ledger?: SourcingLedgerEvent[];
  budget?: { runCapUsd: number; budgetRunId?: string } | null;
  thread?: { title: string | null; messages: TransferMessage[] } | null;
};

// The parts of a project that are not CRM records, for
// packages/twenty-utils/project-transfer.mjs. The CRM records go through the
// normal API.
@Injectable()
export class ProjectTransferService {
  constructor(
    @InjectDataSource()
    private readonly dataSource: DataSource,
    private readonly outreachPeopleCacheService: OutreachPeopleCacheService,
    private readonly sourcingLedgerService: SourcingLedgerService,
    private readonly sourcingBudgetService: SourcingBudgetService,
    private readonly agentChatService: AgentChatService,
  ) {}

  // People are left out: the People tab already has a read endpoint
  async read(scope: TransferScope): Promise<ProjectTransferData> {
    const { workspaceId, projectId } = scope;

    await this.assertProject(scope);
    const [ledger, budget, thread] = await Promise.all([
      this.sourcingLedgerService.read(workspaceId, projectId),
      this.sourcingBudgetService.getStatus(workspaceId, projectId),
      this.readThread(scope),
    ]);

    return {
      ledger,
      budget: isDefined(budget.runCapUsd)
        ? { runCapUsd: budget.runCapUsd, budgetRunId: budget.budgetRunId }
        : null,
      thread,
    };
  }

  // Each part is optional and adds to what is there, so a large project can be
  // sent in several requests and sent again
  async write(scope: TransferScope, data: ProjectTransferData): Promise<void> {
    const { workspaceId, projectId } = scope;

    await this.assertProject(scope);
    if (isDefined(data.people)) {
      const incoming = new Map(data.people.map((row) => [row.id, row]));

      await this.outreachPeopleCacheService.update(
        workspaceId,
        projectId,
        (current) => ({
          people: [
            ...current.filter(({ id }) => !incoming.has(id)),
            ...incoming.values(),
          ],
        }),
      );
    }
    if (isDefined(data.ledger)) {
      await this.sourcingLedgerService.merge(
        workspaceId,
        projectId,
        data.ledger,
      );
    }
    if (isDefined(data.budget)) {
      await this.sourcingBudgetService.configure({
        workspaceId,
        projectId,
        ...data.budget,
      });
    }
    if (isDefined(data.thread)) {
      await this.writeThread(scope, data.thread);
    }
  }

  private async assertProject({
    workspaceId,
    projectId,
  }: TransferScope): Promise<void> {
    const rows: unknown[] = await this.dataSource.query(
      `SELECT 1 FROM "${getWorkspaceSchemaName(workspaceId)}"."_project"
       WHERE id = $1 AND "deletedAt" IS NULL`,
      [projectId],
    );

    if (rows.length === 0) {
      throw new NotFoundException('Project not found');
    }
  }

  private async readThread({
    workspaceId,
    userWorkspaceId,
    projectId,
  }: TransferScope): Promise<ProjectTransferData['thread']> {
    const thread = await this.dataSource
      .getRepository(AgentChatThreadEntity)
      .findOne({
        where: {
          workspaceId,
          userWorkspaceId,
          projectId,
          clientContactId: IsNull(),
          deletedAt: IsNull(),
        },
        order: { createdAt: 'DESC' },
      });

    if (!isDefined(thread)) {
      return null;
    }

    // A queued message would run as a new turn in the other workspace
    const messages = await this.dataSource
      .getRepository(AgentMessageEntity)
      .find({
        where: { threadId: thread.id, status: AgentMessageStatus.SENT },
        relations: { parts: true },
        order: { createdAt: 'ASC' },
      });

    return { title: thread.title, messages };
  }

  private async writeThread(
    { workspaceId, userWorkspaceId, projectId }: TransferScope,
    { title, messages }: NonNullable<ProjectTransferData['thread']>,
  ): Promise<void> {
    const { id: threadId } =
      await this.agentChatService.getOrCreateProjectThread({
        workspaceId,
        userWorkspaceId,
        projectId,
        title,
      });

    await this.dataSource.transaction(async (manager) => {
      const known = await manager.find(AgentMessageEntity, {
        select: { id: true },
        where: { id: In(messages.map(({ id }) => id)) },
      });
      const knownIds = new Set(known.map(({ id }) => id));
      const added = messages.filter(({ id }) => !knownIds.has(id));

      if (added.length === 0) {
        return;
      }

      const turns = new Map(
        added.flatMap(({ turnId, createdAt }) =>
          isDefined(turnId) ? [[turnId, createdAt] as const] : [],
        ),
      );

      await manager
        .createQueryBuilder()
        .insert()
        .into(AgentTurnEntity)
        .values(
          [...turns].map(([id, createdAt]) => ({
            id,
            createdAt,
            threadId,
            workspaceId,
          })),
        )
        .orIgnore()
        .execute();
      await manager.insert(
        AgentMessageEntity,
        added.map(({ id, turnId, role, processedAt, createdAt }) => ({
          id,
          turnId,
          role,
          processedAt,
          createdAt,
          threadId,
          workspaceId,
          status: AgentMessageStatus.SENT,
        })),
      );
      // The files behind a chat message stay in the source workspace: only
      // their names come along
      await manager.insert(
        AgentMessagePartEntity,
        added.flatMap(({ id, parts }) =>
          parts.map((part) => ({
            ...part,
            messageId: id,
            workspaceId,
            fileId: null,
          })),
        ) as Parameters<typeof manager.insert<AgentMessagePartEntity>>[1],
      );
    });
  }
}
