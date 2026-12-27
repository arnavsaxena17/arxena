import { Injectable, Logger } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';

import { DataSource } from 'typeorm';

import { clientProjectScopeSql } from 'src/engine/core-modules/client-agent/utils/client-project-scope.util';
import { samePersonClientContactIdsSql } from 'src/engine/core-modules/client-agent/utils/same-person-client-contact-ids.util';
import { AgentMessageLogService } from 'src/engine/core-modules/whatsapp-agent/agent-message-log.service';
import { AgentChatService } from 'src/engine/metadata-modules/ai/ai-chat/services/agent-chat.service';
import { DecisionsService } from 'src/engine/metadata-modules/ai/ai-decisions/services/decisions.service';
import { findProjectsMentionedInText } from 'src/engine/core-modules/whatsapp-agent/utils/find-projects-mentioned-in-text.util';
import { getWorkspaceSchemaName } from 'src/engine/workspace-datasource/utils/get-workspace-schema-name.util';

const FOCUS_WINDOW_MS = 30 * 60 * 1000;
const DECISION_ROUTE_CONFIDENCE_THRESHOLD = 0.6;
const DECISION_ROUTE_TIMEOUT_MS = 5_000;
const DESK_CHOICE = 'desk';

export type ClientProjectSummary = {
  id: string;
  label: string;
};

export type ClientRoute = {
  threadId: string;
  project: ClientProjectSummary | null;
  routedBy: 'swipe_reply' | 'pending_question' | 'name_match' | 'decision' | 'focus' | 'desk';
};

type ProjectRow = {
  id: string;
  name: string | null;
  searchName: string | null;
};

// Picks the thread an inbound client message belongs to. Mirrors the recruiter
// router, but scoped to the client's own projects and with a client desk
// thread per client contact.
@Injectable()
export class ClientAgentRouterService {
  private readonly logger = new Logger(ClientAgentRouterService.name);

  constructor(
    private readonly agentChatService: AgentChatService,
    private readonly agentMessageLogService: AgentMessageLogService,
    private readonly decisionsService: DecisionsService,
    @InjectDataSource()
    private readonly dataSource: DataSource,
  ) {}

  async route({
    workspaceId,
    userWorkspaceId,
    clientContactId,
    text,
    replyToMessageId,
    projectId,
  }: {
    workspaceId: string;
    userWorkspaceId: string;
    clientContactId: string;
    text: string;
    replyToMessageId: string | null;
    projectId?: string | null;
  }): Promise<ClientRoute> {
    // A supplied project only counts when it is linked to this contact
    if (
      isNonEmpty(projectId) &&
      (await this.findClientProjects({ workspaceId, clientContactId })).some(
        (project) => project.id === projectId,
      )
    ) {
      return this.routeToProject({
        workspaceId,
        userWorkspaceId,
        clientContactId,
        projectId,
        routedBy: 'name_match',
      });
    }
    if (isNonEmpty(replyToMessageId)) {
      const repliedTo =
        await this.agentMessageLogService.findOutboundClientByExternalMessageId(
          workspaceId,
          replyToMessageId,
        );

      if (repliedTo) {
        return this.routeToProject({
          workspaceId,
          userWorkspaceId,
          clientContactId,
          projectId: repliedTo.projectId,
          routedBy: 'swipe_reply',
        });
      }
    }

    const deskThreadId = await this.resolveDeskThread({
      workspaceId,
      userWorkspaceId,
      clientContactId,
    });
    const pending = await this.findThreadAwaitingAnswer({
      workspaceId,
      userWorkspaceId,
      clientContactId,
      deskThreadId,
    });

    if (pending) {
      return {
        threadId: pending.threadId,
        project: pending.projectId
          ? await this.findProject(workspaceId, pending.projectId)
          : null,
        routedBy: 'pending_question',
      };
    }

    const mentioned = await this.findMentionedProjects({
      workspaceId,
      clientContactId,
      text,
    });

    if (mentioned.length === 1) {
      return this.routeToProject({
        workspaceId,
        userWorkspaceId,
        clientContactId,
        projectId: mentioned[0].id,
        routedBy: 'name_match',
      });
    }

    const focusedProjectId = await this.findFocusedProjectId({
      workspaceId,
      clientContactId,
    });

    const decided = await this.decideProject({
      workspaceId,
      clientContactId,
      text,
      focusedProjectId,
    });

    if (decided) {
      if (decided.projectId === null) {
        return { threadId: deskThreadId, project: null, routedBy: 'decision' };
      }

      return this.routeToProject({
        workspaceId,
        userWorkspaceId,
        clientContactId,
        projectId: decided.projectId,
        routedBy: 'decision',
      });
    }

    if (isNonEmpty(focusedProjectId)) {
      return this.routeToProject({
        workspaceId,
        userWorkspaceId,
        clientContactId,
        projectId: focusedProjectId,
        routedBy: 'focus',
      });
    }

    return { threadId: deskThreadId, project: null, routedBy: 'desk' };
  }

  async routeToProject({
    workspaceId,
    userWorkspaceId,
    clientContactId,
    projectId,
    routedBy,
  }: {
    workspaceId: string;
    userWorkspaceId: string;
    clientContactId: string;
    projectId: string | null;
    routedBy: ClientRoute['routedBy'];
  }): Promise<ClientRoute> {
    const project = isNonEmpty(projectId)
      ? await this.findProject(workspaceId, projectId)
      : null;

    if (!project) {
      return {
        threadId: await this.resolveDeskThread({
          workspaceId,
          userWorkspaceId,
          clientContactId,
        }),
        project: null,
        routedBy,
      };
    }

    const schema = getWorkspaceSchemaName(workspaceId);
    // The thread may have been opened from another of this person's contact rows
    const existing: Array<{ id: string }> = await this.dataSource.query(
      `SELECT id FROM core."agentChatThread"
       WHERE "userWorkspaceId" = $1 AND "workspaceId" = $2
         AND "clientContactId" IN ${samePersonClientContactIdsSql(schema, '$3')}
         AND "projectId" = $4 AND lane = 'client' AND "deletedAt" IS NULL
       ORDER BY "createdAt" DESC LIMIT 1`,
      [userWorkspaceId, workspaceId, clientContactId, project.id],
    );

    if (existing[0]) {
      return { threadId: existing[0].id, project, routedBy };
    }

    const thread = await this.agentChatService.getOrCreateProjectThread({
      userWorkspaceId,
      workspaceId,
      projectId: project.id,
      title: project.label,
      clientContactId,
      lane: 'client',
    });

    return { threadId: thread.id, project, routedBy };
  }

  async findProject(
    workspaceId: string,
    projectId: string,
  ): Promise<ClientProjectSummary | null> {
    const rows: ProjectRow[] = await this.dataSource.query(
      `SELECT id, name, "searchName" FROM "${getWorkspaceSchemaName(workspaceId)}"."_project"
       WHERE id = $1 AND "deletedAt" IS NULL LIMIT 1`,
      [projectId],
    );

    return rows[0] ? toProjectSummary(rows[0]) : null;
  }

  async findThreadProject(
    workspaceId: string,
    threadId: string,
  ): Promise<ClientProjectSummary | null> {
    const rows: Array<{ projectId: string | null }> =
      await this.dataSource.query(
        `SELECT "projectId" FROM core."agentChatThread" WHERE id = $1 LIMIT 1`,
        [threadId],
      );
    const projectId = rows[0]?.projectId;

    return isNonEmpty(projectId)
      ? this.findProject(workspaceId, projectId)
      : null;
  }

  async resolveDeskThread({
    workspaceId,
    userWorkspaceId,
    clientContactId,
  }: {
    workspaceId: string;
    userWorkspaceId: string;
    clientContactId: string;
  }): Promise<string> {
    const schema = getWorkspaceSchemaName(workspaceId);
    const existing: Array<{ id: string }> = await this.dataSource.query(
      `SELECT id FROM core."agentChatThread"
       WHERE "userWorkspaceId" = $1 AND "workspaceId" = $2
         AND "clientContactId" IN ${samePersonClientContactIdsSql(schema, '$3')} AND "projectId" IS NULL
         AND "deletedAt" IS NULL
       ORDER BY "createdAt" DESC LIMIT 1`,
      [userWorkspaceId, workspaceId, clientContactId],
    );

    if (existing[0]) {
      return existing[0].id;
    }

    const thread = await this.agentChatService.createThread({
      userWorkspaceId,
      workspaceId,
      clientContactId,
      lane: 'client',
    });

    return thread.id;
  }

  private async findFocusedProjectId({
    workspaceId,
    clientContactId,
  }: {
    workspaceId: string;
    clientContactId: string;
  }): Promise<string | null> {
    const latest =
      await this.agentMessageLogService.findLatestForClientContact(
        workspaceId,
        clientContactId,
      );

    if (
      !latest ||
      !isNonEmpty(latest.projectId) ||
      Date.now() - new Date(latest.createdAt).getTime() >= FOCUS_WINDOW_MS
    ) {
      return null;
    }

    return latest.projectId;
  }

  private async decideProject({
    workspaceId,
    clientContactId,
    text,
    focusedProjectId,
  }: {
    workspaceId: string;
    clientContactId: string;
    text: string;
    focusedProjectId: string | null;
  }): Promise<{ projectId: string | null } | null> {
    if (!this.decisionsService.isConfigured()) {
      return null;
    }

    const projects = await this.findClientProjects({
      workspaceId,
      clientContactId,
    });

    if (projects.length === 0) {
      return null;
    }

    const criteria: Record<string, string> = {
      [DESK_CHOICE]:
        'A general question or a new requirement that is not about any specific project',
    };

    for (const project of projects) {
      criteria[project.id] = project.label;
    }

    const focusedProject = isNonEmpty(focusedProjectId)
      ? projects.find((project) => project.id === focusedProjectId)
      : undefined;

    let timeoutHandle: ReturnType<typeof setTimeout> | undefined;

    try {
      const result = await Promise.race([
        this.decisionsService.evaluate({
          state: {
            message: text,
            focusedProject: focusedProject
              ? { id: focusedProject.id, label: focusedProject.label }
              : null,
            projects: projects.map((project) => ({
              id: project.id,
              label: project.label,
            })),
          },
          questions: {
            project: {
              type: 'choice',
              instructions:
                'Which project is the client\'s message about? Pick the project the message refers to, even if it is phrased indirectly or differs from the focused project. Pick "desk" only when the message is general or starts a new requirement.',
              criteria,
            },
          },
        }),
        new Promise<never>((_, reject) => {
          timeoutHandle = setTimeout(
            () => reject(new Error('Decision routing timed out')),
            DECISION_ROUTE_TIMEOUT_MS,
          );
        }),
      ]);

      const answer = result.answers.project;

      if (!answer || answer.type !== 'choice') {
        return null;
      }

      const confidence =
        answer.probabilities[answer.choice] ??
        (answer.choice === DESK_CHOICE ? 1 : 0);

      if (confidence < DECISION_ROUTE_CONFIDENCE_THRESHOLD) {
        return null;
      }

      if (answer.choice === DESK_CHOICE) {
        return { projectId: null };
      }

      return projects.some((project) => project.id === answer.choice)
        ? { projectId: answer.choice }
        : null;
    } catch (error) {
      this.logger.warn(
        `Client decision routing failed, falling back to deterministic route: ${
          error instanceof Error ? error.message : String(error)
        }`,
      );

      return null;
    } finally {
      if (timeoutHandle) {
        clearTimeout(timeoutHandle);
      }
    }
  }

  private async findClientProjects({
    workspaceId,
    clientContactId,
  }: {
    workspaceId: string;
    clientContactId: string;
  }): Promise<ClientProjectSummary[]> {
    const schema = getWorkspaceSchemaName(workspaceId);
    // Closed jobs are included: a client may still ask about them
    const rows: ProjectRow[] = await this.dataSource.query(
      `SELECT p.id, p.name, p."searchName"
       FROM "${getWorkspaceSchemaName(workspaceId)}"."_project" p
       WHERE p."deletedAt" IS NULL AND ${clientProjectScopeSql(schema, '$1')}
       ORDER BY p."isActive" DESC NULLS LAST, p."updatedAt" DESC
       LIMIT 500`,
      [clientContactId],
    );

    return rows.map(toProjectSummary);
  }

  private async findMentionedProjects({
    workspaceId,
    clientContactId,
    text,
  }: {
    workspaceId: string;
    clientContactId: string;
    text: string;
  }): Promise<ClientProjectSummary[]> {
    const projects = await this.findClientProjects({
      workspaceId,
      clientContactId,
    });
    const rows: ProjectRow[] = projects.map((project) => ({
      id: project.id,
      name: project.label,
      searchName: project.label,
    }));

    return findProjectsMentionedInText(rows, text).map(toProjectSummary);
  }

  private async findThreadAwaitingAnswer({
    workspaceId,
    userWorkspaceId,
    clientContactId,
    deskThreadId,
  }: {
    workspaceId: string;
    userWorkspaceId: string;
    clientContactId: string;
    deskThreadId: string;
  }): Promise<{ threadId: string; projectId: string | null } | null> {
    const schema = getWorkspaceSchemaName(workspaceId);
    const rows: Array<{ id: string; projectId: string | null }> =
      await this.dataSource.query(
        `SELECT t.id, t."projectId" FROM core."agentChatThread" t
         WHERE t."userWorkspaceId" = $1 AND t."workspaceId" = $2
           AND t."clientContactId" IN ${samePersonClientContactIdsSql(schema, '$3')}
           AND t."deletedAt" IS NULL AND t."pendingToolCallId" IS NOT NULL
           AND (t.id = $4 OR t."projectId" IS NOT NULL)
           AND EXISTS (
             SELECT 1 FROM core."agentMessagePart" p
             WHERE p."toolCallId" = t."pendingToolCallId"
               AND (p.type LIKE '%ask_question%' OR p.type LIKE '%propose_tool_call%')
           )
         ORDER BY t."updatedAt" DESC LIMIT 1`,
        [userWorkspaceId, workspaceId, clientContactId, deskThreadId],
      );

    return rows[0]
      ? { threadId: rows[0].id, projectId: rows[0].projectId }
      : null;
  }
}

const isNonEmpty = (value?: string | null): value is string =>
  typeof value === 'string' && value.trim().length > 0;

const toProjectSummary = (row: ProjectRow): ClientProjectSummary => ({
  id: row.id,
  label: row.searchName?.trim() || row.name?.trim() || row.id,
});
