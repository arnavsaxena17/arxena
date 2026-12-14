import { Injectable } from '@nestjs/common';
import { InjectDataSource, InjectRepository } from '@nestjs/typeorm';

import { DataSource, Repository } from 'typeorm';

import { UserWorkspaceEntity } from 'src/engine/core-modules/user-workspace/user-workspace.entity';
import {
  AgentMessageLogService,
  type AgentMessageRoute,
} from 'src/engine/core-modules/whatsapp-agent/agent-message-log.service';
import { AgentChatService } from 'src/engine/metadata-modules/ai/ai-chat/services/agent-chat.service';
import { findProjectsMentionedInText } from 'src/engine/core-modules/whatsapp-agent/utils/find-projects-mentioned-in-text.util';
import { getWorkspaceSchemaName } from 'src/engine/workspace-datasource/utils/get-workspace-schema-name.util';

// How long the last project the recruiter talked about stays the default
const FOCUS_WINDOW_MS = 30 * 60 * 1000;

export type ProjectSummary = {
  id: string;
  label: string;
};

export type WhatsappRoute = {
  threadId: string;
  project: ProjectSummary | null;
  routedBy: AgentMessageRoute;
};

type ProjectRow = {
  id: string;
  name: string | null;
  searchName: string | null;
  jobCode: string | null;
};

// Picks the thread an inbound recruiter message belongs to (A4). Project
// threads are shared with the web app (B2); the desk thread is the one
// without a project, kept at userWorkspace.whatsappActiveThreadId.
@Injectable()
export class WhatsappAgentRouterService {
  constructor(
    private readonly agentChatService: AgentChatService,
    private readonly agentMessageLogService: AgentMessageLogService,
    @InjectRepository(UserWorkspaceEntity)
    private readonly userWorkspaceRepository: Repository<UserWorkspaceEntity>,
    @InjectDataSource()
    private readonly dataSource: DataSource,
  ) {}

  async route({
    workspaceId,
    userWorkspace,
    recruiterId,
    text,
    replyToMessageId,
  }: {
    workspaceId: string;
    userWorkspace: UserWorkspaceEntity;
    recruiterId: string | null;
    text: string;
    replyToMessageId: string | null;
  }): Promise<WhatsappRoute> {
    // 1. Swipe-reply to one of our messages: that message's project
    if (isNonEmpty(replyToMessageId)) {
      const repliedTo =
        await this.agentMessageLogService.findOutboundByExternalMessageId(
          workspaceId,
          replyToMessageId,
        );

      if (repliedTo) {
        return this.routeToProject({
          workspaceId,
          userWorkspace,
          projectId: repliedTo.projectId,
          routedBy: 'swipe_reply',
        });
      }
    }

    // 2. An open ask_question must be answered, wherever it is waiting
    const deskThreadId = await this.resolveDeskThread(
      userWorkspace,
      workspaceId,
    );
    const pending = await this.findThreadAwaitingAnswer({
      workspaceId,
      userWorkspaceId: userWorkspace.id,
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

    // 3. Focus: the last project this recruiter and the agent talked about
    if (isNonEmpty(recruiterId)) {
      const latest = await this.agentMessageLogService.findLatestForRecruiter(
        workspaceId,
        recruiterId,
      );

      if (
        latest &&
        isNonEmpty(latest.projectId) &&
        Date.now() - new Date(latest.createdAt).getTime() < FOCUS_WINDOW_MS
      ) {
        return this.routeToProject({
          workspaceId,
          userWorkspace,
          projectId: latest.projectId,
          routedBy: 'focus',
        });
      }
    }

    // 4. The text names exactly one active project
    const mentioned = await this.findMentionedActiveProjects(workspaceId, text);

    if (mentioned.length === 1) {
      return this.routeToProject({
        workspaceId,
        userWorkspace,
        projectId: mentioned[0].id,
        routedBy: 'name_match',
      });
    }

    return { threadId: deskThreadId, project: null, routedBy: 'desk' };
  }

  // A command has no text to route on, so it applies to the thread the
  // recruiter is in: the one waiting on them, else the last one they used.
  async resolveCommandThread({
    workspaceId,
    userWorkspace,
    recruiterId,
  }: {
    workspaceId: string;
    userWorkspace: UserWorkspaceEntity;
    recruiterId: string | null;
  }): Promise<WhatsappRoute> {
    const deskThreadId = await this.resolveDeskThread(
      userWorkspace,
      workspaceId,
    );
    const pending = await this.findThreadAwaitingAnswer({
      workspaceId,
      userWorkspaceId: userWorkspace.id,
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

    if (isNonEmpty(recruiterId)) {
      const latest = await this.agentMessageLogService.findLatestForRecruiter(
        workspaceId,
        recruiterId,
      );

      if (
        latest &&
        isNonEmpty(latest.projectId) &&
        Date.now() - new Date(latest.createdAt).getTime() < FOCUS_WINDOW_MS
      ) {
        return this.routeToProject({
          workspaceId,
          userWorkspace,
          projectId: latest.projectId,
          routedBy: 'focus',
        });
      }
    }

    return { threadId: deskThreadId, project: null, routedBy: 'desk' };
  }

  // The desk thread is the one without a project, kept at
  // userWorkspace.whatsappActiveThreadId. A reset replaces it, so the pointer
  // has to move with it.
  async repointDeskThread({
    userWorkspace,
    threadId,
  }: {
    userWorkspace: UserWorkspaceEntity;
    threadId: string;
  }): Promise<void> {
    await this.userWorkspaceRepository.update(userWorkspace.id, {
      whatsappActiveThreadId: threadId,
    });
    userWorkspace.whatsappActiveThreadId = threadId;
  }

  async routeToProject({
    workspaceId,
    userWorkspace,
    projectId,
    routedBy,
  }: {
    workspaceId: string;
    userWorkspace: UserWorkspaceEntity;
    projectId: string | null;
    routedBy: AgentMessageRoute;
  }): Promise<WhatsappRoute> {
    const project = isNonEmpty(projectId)
      ? await this.findProject(workspaceId, projectId)
      : null;

    if (!project) {
      return {
        threadId: await this.resolveDeskThread(userWorkspace, workspaceId),
        project: null,
        routedBy,
      };
    }

    const thread = await this.agentChatService.getOrCreateProjectThread({
      userWorkspaceId: userWorkspace.id,
      workspaceId,
      projectId: project.id,
      title: project.label,
    });

    return { threadId: thread.id, project, routedBy };
  }

  async findProject(
    workspaceId: string,
    projectId: string,
  ): Promise<ProjectSummary | null> {
    const rows: ProjectRow[] = await this.dataSource.query(
      `SELECT id, name, "searchName", "jobCode" FROM "${getWorkspaceSchemaName(workspaceId)}"."_project"
       WHERE id = $1 AND "deletedAt" IS NULL LIMIT 1`,
      [projectId],
    );

    return rows[0] ? toProjectSummary(rows[0]) : null;
  }

  async findThreadProject(
    workspaceId: string,
    threadId: string,
  ): Promise<ProjectSummary | null> {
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

  // The desk thread (no project): general questions and new requirements
  async resolveDeskThread(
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
    userWorkspace.whatsappActiveThreadId = thread.id;

    return thread.id;
  }

  private async findThreadAwaitingAnswer({
    workspaceId,
    userWorkspaceId,
    deskThreadId,
  }: {
    workspaceId: string;
    userWorkspaceId: string;
    deskThreadId: string;
  }): Promise<{ threadId: string; projectId: string | null } | null> {
    // Only threads WhatsApp can reach: the desk thread and project threads.
    // A wait_for_duration pause also sets pendingToolCallId, so the part type
    // is checked too. A proposed call parks the same way and is answered in
    // words, so it routes back here as well.
    const rows: Array<{ id: string; projectId: string | null }> =
      await this.dataSource.query(
        `SELECT t.id, t."projectId" FROM core."agentChatThread" t
         WHERE t."userWorkspaceId" = $1 AND t."workspaceId" = $2
           AND t."deletedAt" IS NULL AND t."pendingToolCallId" IS NOT NULL
           AND (t.id = $3 OR t."projectId" IS NOT NULL)
           AND EXISTS (
             SELECT 1 FROM core."agentMessagePart" p
             WHERE p."toolCallId" = t."pendingToolCallId"
               AND (p.type LIKE '%ask_question%' OR p.type LIKE '%propose_tool_call%')
           )
         ORDER BY t."updatedAt" DESC LIMIT 1`,
        [userWorkspaceId, workspaceId, deskThreadId],
      );

    return rows[0]
      ? { threadId: rows[0].id, projectId: rows[0].projectId }
      : null;
  }

  private async findMentionedActiveProjects(
    workspaceId: string,
    text: string,
  ): Promise<ProjectSummary[]> {
    const rows: ProjectRow[] = await this.dataSource.query(
      `SELECT id, name, "searchName", "jobCode" FROM "${getWorkspaceSchemaName(workspaceId)}"."_project"
       WHERE "deletedAt" IS NULL AND "isActive" IS TRUE LIMIT 500`,
    );

    return findProjectsMentionedInText(rows, text).map(toProjectSummary);
  }
}

const isNonEmpty = (value?: string | null): value is string =>
  typeof value === 'string' && value.trim().length > 0;

const toProjectSummary = (row: ProjectRow): ProjectSummary => ({
  id: row.id,
  label: row.searchName?.trim() || row.name?.trim() || row.jobCode || row.id,
});
