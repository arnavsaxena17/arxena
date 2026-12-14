import { Inject, Injectable, Logger } from '@nestjs/common';
import { InjectDataSource, InjectRepository } from '@nestjs/typeorm';

import { DataSource, Repository } from 'typeorm';

import {
  type CandidateLaneEvent,
  renderCandidateLaneEvent,
} from 'twenty-shared/arx';

import { CacheStorageNamespace } from 'src/engine/core-modules/cache-storage/types/cache-storage-namespace.enum';
import { CacheStorageService } from 'src/engine/core-modules/cache-storage/services/cache-storage.service';
import { InjectMessageQueue } from 'src/engine/core-modules/message-queue/decorators/message-queue.decorator';
import { MessageQueue } from 'src/engine/core-modules/message-queue/message-queue.constants';
import { MessageQueueService } from 'src/engine/core-modules/message-queue/services/message-queue.service';
import { RECRUITER_AGENT_TURN_JOB_NAME } from 'src/engine/core-modules/recruiter-agent/constants/recruiter-agent-job-names.constant';
import { type RecruiterAgentTurnJobData } from 'src/engine/core-modules/recruiter-agent/types/recruiter-agent-job-data.type';
import {
  type CandidateNewsSnapshot,
  classifyCandidateNews,
} from 'src/engine/core-modules/recruiter-agent/utils/classify-candidate-news.util';
import { UserWorkspaceEntity } from 'src/engine/core-modules/user-workspace/user-workspace.entity';
import { WhatsappAgentRouterService } from 'src/engine/core-modules/whatsapp-agent/whatsapp-agent-router.service';
import { AgentChatService } from 'src/engine/metadata-modules/ai/ai-chat/services/agent-chat.service';
import { getWorkspaceSchemaName } from 'src/engine/workspace-datasource/utils/get-workspace-schema-name.util';

export const CANDIDATE_NEWS_PREFIX = 'Candidate update:';

// An event id is remembered for a day: long enough that a retried listener or
// a replayed batch is a no-op, short enough that the key set stays small.
const EVENT_DEDUPE_TTL_MS = 24 * 60 * 60 * 1000;

// D4: candidate news reaches the project thread of the project's recruiter
@Injectable()
export class CandidateNewsService {
  private readonly logger = new Logger(CandidateNewsService.name);

  constructor(
    @InjectMessageQueue(MessageQueue.aiStreamQueue)
    private readonly messageQueueService: MessageQueueService,
    private readonly agentChatService: AgentChatService,
    private readonly whatsappAgentRouterService: WhatsappAgentRouterService,
    @InjectRepository(UserWorkspaceEntity)
    private readonly userWorkspaceRepository: Repository<UserWorkspaceEntity>,
    @InjectDataSource()
    private readonly dataSource: DataSource,
    @Inject(CacheStorageNamespace.EngineOutreachCommand)
    private readonly cache: CacheStorageService,
  ) {}

  async handleCandidateChange({
    workspaceId,
    before,
    after,
  }: {
    workspaceId: string;
    before: CandidateNewsSnapshot | undefined;
    after: CandidateNewsSnapshot | undefined;
  }): Promise<void> {
    const events = classifyCandidateNews(before, after);

    if (events.length === 0 || !after?.projectId) {
      return;
    }

    await this.publishEvents({
      workspaceId,
      projectId: after.projectId,
      events,
    });
  }

  // The lane reports facts it knows directly (a stage it queued, an answer it
  // relayed) through the same path as the classifier, so the thread line and
  // the dedupe are shared.
  async publishEvents({
    workspaceId,
    projectId,
    events,
  }: {
    workspaceId: string;
    projectId: string;
    events: CandidateLaneEvent[];
  }): Promise<void> {
    const fresh = await this.dropSeenEvents(workspaceId, events);

    if (fresh.length === 0) {
      return;
    }

    const userWorkspace = await this.findProjectRecruiter(
      workspaceId,
      projectId,
    );

    if (!userWorkspace) {
      return;
    }

    const route = await this.whatsappAgentRouterService.routeToProject({
      workspaceId,
      userWorkspace,
      projectId,
      routedBy: 'agent',
    });

    if (!route.project) {
      return;
    }

    const turnLines = fresh
      .filter((event) => event.attention === 'turn')
      .map(renderCandidateLaneEvent);
    const noteLines = fresh
      .filter((event) => event.attention === 'note')
      .map(renderCandidateLaneEvent);

    if (turnLines.length > 0) {
      // Notes ride along with the turn rather than as separate messages
      await this.messageQueueService.add<RecruiterAgentTurnJobData>(
        RECRUITER_AGENT_TURN_JOB_NAME,
        {
          workspaceId,
          userWorkspaceId: userWorkspace.id,
          threadId: route.threadId,
          text: `${CANDIDATE_NEWS_PREFIX} ${[...turnLines, ...noteLines].join(' ')}`,
        },
      );

      return;
    }

    await this.agentChatService.addMessage({
      threadId: route.threadId,
      workspaceId,
      uiMessage: {
        role: 'user',
        parts: [
          {
            type: 'text',
            text: `${CANDIDATE_NEWS_PREFIX} ${noteLines.join(' ')} (automatic note, no reply needed)`,
          },
        ],
      },
    });
  }

  // The same fact can arrive twice: a retried listener, a replayed batch, or a
  // write that emits two events. The event id is the identity, so the second
  // arrival is dropped rather than posted again.
  private async dropSeenEvents(
    workspaceId: string,
    events: CandidateLaneEvent[],
  ): Promise<CandidateLaneEvent[]> {
    const fresh: CandidateLaneEvent[] = [];

    for (const event of events) {
      const key = `candidate-lane-event:${workspaceId}:${event.eventId}`;
      const claimed = await this.cache.setIfAbsent(
        key,
        true,
        EVENT_DEDUPE_TTL_MS,
      );

      if (claimed) {
        fresh.push(event);
      }
    }

    return fresh;
  }

  private async findProjectRecruiter(
    workspaceId: string,
    projectId: string,
  ): Promise<UserWorkspaceEntity | null> {
    const rows: Array<{ userId: string | null }> = await this.dataSource.query(
      `SELECT wm."userId" FROM "${getWorkspaceSchemaName(workspaceId)}"."_project" p
       JOIN "${getWorkspaceSchemaName(workspaceId)}"."workspaceMember" wm ON wm.id = p."recruiterId"
       WHERE p.id = $1 LIMIT 1`,
      [projectId],
    );
    const userId = rows[0]?.userId;

    if (!userId) {
      this.logger.log(
        `Project ${projectId} has no recruiter; candidate news not posted`,
      );

      return null;
    }

    return this.userWorkspaceRepository.findOne({
      where: { userId, workspaceId },
    });
  }
}
