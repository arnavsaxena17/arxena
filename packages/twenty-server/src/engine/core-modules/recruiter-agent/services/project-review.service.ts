import { Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { InjectDataSource, InjectRepository } from '@nestjs/typeorm';

import { WorkspaceActivationStatus } from 'twenty-shared/workspace';
import { DataSource, Repository } from 'typeorm';

import { resolveCandidateTimeZone } from 'src/engine/core-modules/arx-chat/utils/candidate-send-window.util';
import { InjectCacheStorage } from 'src/engine/core-modules/cache-storage/decorators/cache-storage.decorator';
import { CacheStorageService } from 'src/engine/core-modules/cache-storage/services/cache-storage.service';
import { CacheStorageNamespace } from 'src/engine/core-modules/cache-storage/types/cache-storage-namespace.enum';
import { InjectMessageQueue } from 'src/engine/core-modules/message-queue/decorators/message-queue.decorator';
import { MessageQueue } from 'src/engine/core-modules/message-queue/message-queue.constants';
import { MessageQueueService } from 'src/engine/core-modules/message-queue/services/message-queue.service';
import {
  NOTHING_TO_SEND,
  PROJECT_REVIEW_PREFIX,
} from 'src/engine/core-modules/recruiter-agent/constants/agent-originated-message.constants';
import { PROJECT_REVIEW_JOB_NAME } from 'src/engine/core-modules/recruiter-agent/constants/recruiter-agent-job-names.constant';
import { type ProjectReviewJobData } from 'src/engine/core-modules/recruiter-agent/types/recruiter-agent-job-data.type';
import { UserWorkspaceEntity } from 'src/engine/core-modules/user-workspace/user-workspace.entity';
import { WhatsappAgentRouterService } from 'src/engine/core-modules/whatsapp-agent/whatsapp-agent-router.service';
import { WhatsappAgentService } from 'src/engine/core-modules/whatsapp-agent/whatsapp-agent.service';
import { WorkspaceEntity } from 'src/engine/core-modules/workspace/workspace.entity';
import { DESK_PROJECT_NAME } from 'src/engine/metadata-modules/ai/ai-chat/constants/desk-project-name.constant';
import { AgentChatService } from 'src/engine/metadata-modules/ai/ai-chat/services/agent-chat.service';
import { getWorkspaceSchemaName } from 'src/engine/workspace-datasource/utils/get-workspace-schema-name.util';

// A project nobody has touched for this long costs no more reviews
const QUIET_AFTER_DAYS = 14;
// Reviews run one after another so a morning does not open every project at once
const STAGGER_MS = 30 * 1000;
const REVIEWED_TTL_MS = 20 * 60 * 60 * 1000;
// A question the recruiter was only just asked is left alone
const FRESH_QUESTION_MS = 12 * 60 * 60 * 1000;

const REVIEW_TEXT = `${PROJECT_REVIEW_PREFIX} Look at where this project stands and decide what moves it forward today. Load the recruiting-lifecycle skill first. If nothing needs doing or saying, reply with exactly ${NOTHING_TO_SEND}.`;

// One plain wake-up per live project each weekday. It carries no opinion on
// what is due: the agent reads the project and decides. This catches the
// follow-ups the agent did not schedule for itself.
@Injectable()
export class ProjectReviewService {
  private readonly logger = new Logger(ProjectReviewService.name);

  constructor(
    @InjectMessageQueue(MessageQueue.aiStreamQueue)
    private readonly messageQueueService: MessageQueueService,
    private readonly whatsappAgentService: WhatsappAgentService,
    private readonly whatsappAgentRouterService: WhatsappAgentRouterService,
    private readonly agentChatService: AgentChatService,
    @InjectRepository(UserWorkspaceEntity)
    private readonly userWorkspaceRepository: Repository<UserWorkspaceEntity>,
    @InjectRepository(WorkspaceEntity)
    private readonly workspaceRepository: Repository<WorkspaceEntity>,
    @InjectDataSource()
    private readonly dataSource: DataSource,
    @InjectCacheStorage(CacheStorageNamespace.EngineRecruiterAgent)
    private readonly cache: CacheStorageService,
  ) {}

  @Cron('0 10 * * 1-5', {
    name: 'project-review',
    timeZone: resolveCandidateTimeZone(null),
  })
  async queueReviews(): Promise<number> {
    // Off until asked for: it messages real recruiters and spends model credits
    if (process.env.PROJECT_REVIEW_ENABLED !== 'true') {
      return 0;
    }

    const workspaces = await this.workspaceRepository.find({
      select: ['id'],
      where: { activationStatus: WorkspaceActivationStatus.ACTIVE },
    });
    let queued = 0;

    for (const { id: workspaceId } of workspaces) {
      try {
        for (const project of await this.findLiveProjects(workspaceId)) {
          // The server and the worker both run this schedule
          const claimed = await this.cache.setIfAbsent(
            `project-review:${project.projectId}`,
            true,
            REVIEWED_TTL_MS,
          );

          if (!claimed) {
            continue;
          }

          await this.messageQueueService.add<ProjectReviewJobData>(
            PROJECT_REVIEW_JOB_NAME,
            { workspaceId, ...project },
            { delay: queued * STAGGER_MS },
          );
          queued++;
        }
      } catch (error) {
        // A workspace without the recruiting tables must not stop the others
        this.logger.warn(
          `Project review skipped workspace ${workspaceId}: ${error instanceof Error ? error.message : String(error)}`,
        );
      }
    }

    return queued;
  }

  async review({
    workspaceId,
    userWorkspaceId,
    projectId,
  }: ProjectReviewJobData): Promise<void> {
    const userWorkspace = await this.userWorkspaceRepository.findOne({
      where: { id: userWorkspaceId, workspaceId },
    });

    if (!userWorkspace) {
      return;
    }

    const { threadId, project } =
      await this.whatsappAgentRouterService.routeToProject({
        workspaceId,
        userWorkspace,
        projectId,
        routedBy: 'agent',
      });

    // Deleted since it was queued: the route falls back to the desk
    if (!project || !(await this.releaseOldQuestion(workspaceId, threadId))) {
      return;
    }

    await this.whatsappAgentService.runAgentTurn({
      workspaceId,
      userWorkspaceId,
      threadId,
      text: REVIEW_TEXT,
    });
  }

  // An unanswered question holds every later turn on the thread. An old one is
  // let go so the agent can see it went unanswered and decide whether to ask
  // again. Returns false when the thread should be left alone.
  private async releaseOldQuestion(
    workspaceId: string,
    threadId: string,
  ): Promise<boolean> {
    const rows: Array<{ pendingToolCallId: string | null; updatedAt: Date }> =
      await this.dataSource.query(
        `SELECT "pendingToolCallId", "updatedAt" FROM core."agentChatThread" WHERE id = $1`,
        [threadId],
      );
    const thread = rows[0];

    if (!thread?.pendingToolCallId) {
      return true;
    }

    if (Date.now() - new Date(thread.updatedAt).getTime() < FRESH_QUESTION_MS) {
      return false;
    }

    await this.agentChatService.skipPendingToolCall({
      threadId,
      toolCallId: thread.pendingToolCallId,
      workspaceId,
    });

    return true;
  }

  private async findLiveProjects(
    workspaceId: string,
  ): Promise<Array<{ projectId: string; userWorkspaceId: string }>> {
    const schema = getWorkspaceSchemaName(workspaceId);

    return this.dataSource.query(
      `SELECT p.id AS "projectId", uw.id AS "userWorkspaceId"
       FROM "${schema}"."_project" p
       JOIN "${schema}"."workspaceMember" wm ON wm.id = p."recruiterId" AND wm."deletedAt" IS NULL
       JOIN core."userWorkspace" uw
         ON uw."userId" = wm."userId" AND uw."workspaceId" = $1 AND uw."deletedAt" IS NULL
       WHERE p."deletedAt" IS NULL
         AND p."isActive" IS NOT FALSE
         AND COALESCE(p."projectStatus"::text, 'OPEN') NOT IN ('ON_HOLD', 'CLOSED', 'FILLED')
         AND lower(COALESCE(p.name, '')) <> lower($2)
         AND (
           p."createdAt" > NOW() - make_interval(days => $3)
           OR EXISTS (
             SELECT 1 FROM "${schema}"."_chatMessage" m
             WHERE m."projectId" = p.id AND m."deletedAt" IS NULL
               AND m."typeOfMessage" IS DISTINCT FROM 'agent_out'
               AND m."createdAt" > NOW() - make_interval(days => $3)
           )
         )
       ORDER BY p."createdAt" ASC`,
      [workspaceId, DESK_PROJECT_NAME, QUIET_AFTER_DAYS],
    );
  }
}
