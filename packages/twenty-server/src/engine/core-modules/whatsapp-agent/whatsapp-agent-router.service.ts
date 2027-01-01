import { Injectable, Logger } from '@nestjs/common';
import { InjectDataSource, InjectRepository } from '@nestjs/typeorm';

import { isDefined } from 'twenty-shared/utils';
import { DataSource, Repository } from 'typeorm';

import { UserWorkspaceEntity } from 'src/engine/core-modules/user-workspace/user-workspace.entity';
import {
  AgentMessageLogService,
  type AgentMessageRoute,
} from 'src/engine/core-modules/whatsapp-agent/agent-message-log.service';
import { DESK_PROJECT_NAME } from 'src/engine/metadata-modules/ai/ai-chat/constants/desk-project-name.constant';
import { AgentChatService } from 'src/engine/metadata-modules/ai/ai-chat/services/agent-chat.service';
import { DecisionsService } from 'src/engine/metadata-modules/ai/ai-decisions/services/decisions.service';
import { findProjectsMentionedInText } from 'src/engine/core-modules/whatsapp-agent/utils/find-projects-mentioned-in-text.util';
import { getWorkspaceSchemaName } from 'src/engine/workspace-datasource/utils/get-workspace-schema-name.util';

// How long the last project the recruiter talked about stays the default
const FOCUS_WINDOW_MS = 30 * 60 * 1000;

// The decision model only picks a project when it is reasonably sure; below
// this the deterministic cascade decides instead.
const DECISION_ROUTE_CONFIDENCE_THRESHOLD = 0.6;

// Moving a message off the project being worked on, when it names no other,
// edits the wrong project if the guess is wrong
const DECISION_LEAVE_FOCUS_THRESHOLD = 0.9;

// Routing sits on the inbound message path, so a slow decision call must not
// hold the turn open.
const DECISION_ROUTE_TIMEOUT_MS = 5_000;

const ACTIVE_PROJECTS_CACHE_TTL_MS = 60_000;

const DESK_CHOICE = 'desk';

const PROJECT_INSTRUCTIONS =
  'Which project is the recruiter\'s message about? The focused project is the one being worked on. A message that carries on earlier work ("carry on", "as I said", "also", "the people you found") or changes its requirements is about the focused project, even when its words resemble another project\'s label. Pick another project only when the message clearly refers to it. Pick "desk" only when the message is general or starts a new requirement, even for the client of an existing project.';

const OPEN_QUESTION_INSTRUCTIONS =
  'The recruiter was just asked openQuestion, about the focused project. Which project is their next message for? A message that starts with the name of another project is addressed to that project, even when it goes on to say yes or no: the recruiter is answering something else there. So is one that asks about another project or gives an instruction for it. A message that answers, delays, questions or comments on openQuestion, or carries on that work, is for the focused project (or "desk" when there is none), even if it mentions another project along the way.';

export type ProjectSummary = {
  id: string;
  label: string;
};

export type WhatsappRoute = {
  threadId: string;
  project: ProjectSummary | null;
  routedBy: AgentMessageRoute;
};

type PendingQuestionThread = {
  threadId: string;
  projectId: string | null;
  question: string | null;
};

type ProjectRow = {
  id: string;
  name: string | null;
  searchName: string | null;
};

// Picks the thread an inbound recruiter message belongs to (A4). Project
// threads are shared with the web app (B2); the desk thread is the one
// without a project, kept at userWorkspace.whatsappActiveThreadId.
@Injectable()
export class WhatsappAgentRouterService {
  private readonly logger = new Logger(WhatsappAgentRouterService.name);
  private readonly activeProjectsCache = new Map<
    string,
    { projects: ProjectSummary[]; expiresAt: number }
  >();

  constructor(
    private readonly agentChatService: AgentChatService,
    private readonly agentMessageLogService: AgentMessageLogService,
    private readonly decisionsService: DecisionsService,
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
    projectId,
  }: {
    workspaceId: string;
    userWorkspace: UserWorkspaceEntity;
    recruiterId: string | null;
    text: string;
    replyToMessageId: string | null;
    projectId?: string | null;
  }): Promise<WhatsappRoute> {
    if (isNonEmpty(projectId)) {
      return this.routeToProject({
        workspaceId,
        userWorkspace,
        projectId,
        routedBy: 'name_match',
      });
    }
    // 1. Swipe-reply to one of our messages: that message's project
    const repliedRoute = await this.routeToRepliedProject({
      workspaceId,
      userWorkspace,
      replyToMessageId,
    });

    if (repliedRoute) {
      return repliedRoute;
    }

    // 2. An open ask_question gets the message, unless the message is clearly
    // about another project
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
      const otherProjectId = await this.findProjectBesidesQuestion({
        workspaceId,
        text,
        pending,
      });

      if (otherProjectId) {
        return this.routeToProject({
          workspaceId,
          userWorkspace,
          projectId: otherProjectId,
          routedBy: 'decision',
        });
      }

      return {
        threadId: pending.threadId,
        project: pending.projectId
          ? await this.findProject(workspaceId, pending.projectId)
          : null,
        routedBy: 'pending_question',
      };
    }

    // 3. The decision model reads the message, the project in focus and the
    // active projects. It only wins when it is confident; a new requirement
    // goes to the desk even when it names an existing client.
    const focusedProjectId = await this.findFocusedProjectId({
      workspaceId,
      recruiterId,
    });
    const decided = await this.decideProject({
      workspaceId,
      text,
      focusedProjectId,
    });

    if (decided?.projectId === null) {
      return { threadId: deskThreadId, project: null, routedBy: 'decision' };
    }

    const mentioned = await this.findMentionedActiveProjects(workspaceId, text);

    // Several projects can share a name (a re-run of the same requirement), and
    // the model cannot tell those apart: the one in focus wins
    const isFocusAmongNamesakes =
      mentioned.length > 1 &&
      mentioned.some((project) => project.id === focusedProjectId);

    if (decided && !isFocusAmongNamesakes) {
      return this.routeToProject({
        workspaceId,
        userWorkspace,
        projectId: decided.projectId,
        routedBy: 'decision',
      });
    }

    // 4. Without a confident decision, a text that names exactly one active
    // project goes there. A name alone is weak evidence: a CEO brief that lists
    // an "Operations Head" among the reportees also names that project.
    if (mentioned.length === 1) {
      return this.routeToProject({
        workspaceId,
        userWorkspace,
        projectId: mentioned[0].id,
        routedBy: 'name_match',
      });
    }

    // 5. Focus: the last project this recruiter and the agent talked about
    if (isNonEmpty(focusedProjectId)) {
      return this.routeToProject({
        workspaceId,
        userWorkspace,
        projectId: focusedProjectId,
        routedBy: 'focus',
      });
    }

    return { threadId: deskThreadId, project: null, routedBy: 'desk' };
  }

  // The question stays open where it is. Null means the message answers it, or
  // nobody is sure enough that it does not.
  private async findProjectBesidesQuestion({
    workspaceId,
    text,
    pending,
  }: {
    workspaceId: string;
    text: string;
    pending: PendingQuestionThread;
  }): Promise<string | null> {
    // "2" cannot name a project
    if (!pending.question || /^\d+$/.test(text.trim())) {
      return null;
    }

    const mentioned = await this.findMentionedActiveProjects(workspaceId, text);
    const namesOnlyAnother =
      mentioned.length === 1 && mentioned[0].id !== pending.projectId;
    const decided = await this.decideProject({
      workspaceId,
      text,
      focusedProjectId: pending.projectId,
      openQuestion: pending.question,
      // The name is already strong evidence, so the model's top pick is enough
      minimumConfidence: namesOnlyAnother ? 0 : DECISION_LEAVE_FOCUS_THRESHOLD,
    });

    return decided?.projectId && decided.projectId !== pending.projectId
      ? decided.projectId
      : null;
  }

  private async findFocusedProjectId({
    workspaceId,
    recruiterId,
  }: {
    workspaceId: string;
    recruiterId: string | null;
  }): Promise<string | null> {
    if (!isNonEmpty(recruiterId)) {
      return null;
    }

    const latest = await this.agentMessageLogService.findLatestForRecruiter(
      workspaceId,
      recruiterId,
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

  // Returns null when the decision model is unavailable, fails, or is not
  // confident enough — the caller then falls back to the deterministic route.
  private async decideProject({
    workspaceId,
    text,
    focusedProjectId,
    openQuestion,
    minimumConfidence,
  }: {
    workspaceId: string;
    text: string;
    focusedProjectId: string | null;
    openQuestion?: string;
    minimumConfidence?: number;
  }): Promise<{ projectId: string | null } | null> {
    if (!this.decisionsService.isConfigured()) {
      return null;
    }

    const projects = await this.findActiveProjects(workspaceId);

    if (projects.length === 0) {
      return null;
    }

    const criteria: Record<string, string> = {
      [DESK_CHOICE]:
        'A general question or new requirement that is not about any specific project',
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
            ...(openQuestion && { openQuestion }),
            projects: projects.map((project) => ({
              id: project.id,
              label: project.label,
            })),
          },
          questions: {
            project: {
              type: 'choice',
              instructions: openQuestion
                ? OPEN_QUESTION_INSTRUCTIONS
                : PROJECT_INSTRUCTIONS,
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

      const leavesFocus =
        isDefined(focusedProject) &&
        answer.choice !== DESK_CHOICE &&
        answer.choice !== focusedProject.id;

      if (
        confidence <
        (minimumConfidence ??
          (leavesFocus
            ? DECISION_LEAVE_FOCUS_THRESHOLD
            : DECISION_ROUTE_CONFIDENCE_THRESHOLD))
      ) {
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
        `Decision routing failed, falling back to deterministic route: ${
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

  private async findActiveProjects(
    workspaceId: string,
  ): Promise<ProjectSummary[]> {
    const cached = this.activeProjectsCache.get(workspaceId);

    if (cached && cached.expiresAt > Date.now()) {
      return cached.projects;
    }

    // Projects the agent creates leave isActive unset; only an explicit false
    // (a project switched off) leaves the routing
    const rows: ProjectRow[] = await this.dataSource.query(
      `SELECT id, name, "searchName" FROM "${getWorkspaceSchemaName(workspaceId)}"."_project"
       WHERE "deletedAt" IS NULL AND "isActive" IS NOT FALSE LIMIT 500`,
    );
    const projects = rows.map(toProjectSummary);

    this.activeProjectsCache.set(workspaceId, {
      projects,
      expiresAt: Date.now() + ACTIVE_PROJECTS_CACHE_TTL_MS,
    });

    return projects;
  }

  // A command has no text to route on, so it applies to the thread the
  // recruiter is in: the one waiting on them, else the last one they used.
  async resolveCommandThread({
    workspaceId,
    userWorkspace,
    recruiterId,
    replyToMessageId,
  }: {
    workspaceId: string;
    userWorkspace: UserWorkspaceEntity;
    recruiterId: string | null;
    replyToMessageId: string | null;
  }): Promise<WhatsappRoute> {
    const repliedRoute = await this.routeToRepliedProject({
      workspaceId,
      userWorkspace,
      replyToMessageId,
    });

    if (repliedRoute) {
      return repliedRoute;
    }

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

    const focusedProjectId = await this.findFocusedProjectId({
      workspaceId,
      recruiterId,
    });

    if (isNonEmpty(focusedProjectId)) {
      return this.routeToProject({
        workspaceId,
        userWorkspace,
        projectId: focusedProjectId,
        routedBy: 'focus',
      });
    }

    return { threadId: deskThreadId, project: null, routedBy: 'desk' };
  }

  private async routeToRepliedProject({
    workspaceId,
    userWorkspace,
    replyToMessageId,
  }: {
    workspaceId: string;
    userWorkspace: UserWorkspaceEntity;
    replyToMessageId: string | null;
  }): Promise<WhatsappRoute | null> {
    if (!isNonEmpty(replyToMessageId)) {
      return null;
    }

    const repliedTo =
      await this.agentMessageLogService.findOutboundByExternalMessageId(
        workspaceId,
        replyToMessageId,
      );

    return repliedTo
      ? this.routeToProject({
          workspaceId,
          userWorkspace,
          projectId: repliedTo.projectId,
          routedBy: 'swipe_reply',
        })
      : null;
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
      `SELECT id, name, "searchName" FROM "${getWorkspaceSchemaName(workspaceId)}"."_project"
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
  }): Promise<PendingQuestionThread | null> {
    // Only threads WhatsApp can reach: the desk thread and project threads.
    // A wait_for_duration pause also sets pendingToolCallId, so the part type
    // is checked too. A proposed call parks the same way and is answered in
    // words, so it routes back here as well.
    const rows: Array<{
      id: string;
      projectId: string | null;
      question?: string | null;
    }> = await this.dataSource.query(
      `SELECT t.id, t."projectId", (
           SELECT COALESCE(
             p."toolOutput"->'result'->'question'->>'question',
             p."toolOutput"->'result'->'proposal'->>'summary'
           ) FROM core."agentMessagePart" p
           WHERE p."toolCallId" = t."pendingToolCallId"
           ORDER BY p."createdAt" DESC LIMIT 1
         ) AS question FROM core."agentChatThread" t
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
      ? {
          threadId: rows[0].id,
          projectId: rows[0].projectId,
          question: rows[0].question ?? null,
        }
      : null;
  }

  private async findMentionedActiveProjects(
    workspaceId: string,
    text: string,
  ): Promise<ProjectSummary[]> {
    // Projects the agent creates leave isActive unset; only an explicit false
    // (a project switched off) leaves the routing
    const rows: ProjectRow[] = await this.dataSource.query(
      `SELECT id, name, "searchName" FROM "${getWorkspaceSchemaName(workspaceId)}"."_project"
       WHERE "deletedAt" IS NULL AND "isActive" IS NOT FALSE LIMIT 500`,
    );

    // The Desk project is a system catch-all; "help desk manager" does not name it
    const namedProjects = rows.filter(
      (row) =>
        row.name?.trim().toLowerCase() !== DESK_PROJECT_NAME.toLowerCase(),
    );

    return findProjectsMentionedInText(namedProjects, text).map(
      toProjectSummary,
    );
  }
}

const isNonEmpty = (value?: string | null): value is string =>
  typeof value === 'string' && value.trim().length > 0;

const toProjectSummary = (row: ProjectRow): ProjectSummary => ({
  id: row.id,
  label: row.searchName?.trim() || row.name?.trim() || row.id,
});
