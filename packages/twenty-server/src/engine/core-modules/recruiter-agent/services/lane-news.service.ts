import { Injectable, Logger } from '@nestjs/common';
import { InjectDataSource, InjectRepository } from '@nestjs/typeorm';

import { DataSource, Repository } from 'typeorm';

import { InjectCacheStorage } from 'src/engine/core-modules/cache-storage/decorators/cache-storage.decorator';
import { CacheStorageService } from 'src/engine/core-modules/cache-storage/services/cache-storage.service';
import { CacheStorageNamespace } from 'src/engine/core-modules/cache-storage/types/cache-storage-namespace.enum';
import {
  CANDIDATE_NEWS_PREFIX,
  CLIENT_NEWS_PREFIX,
} from 'src/engine/core-modules/recruiter-agent/constants/agent-originated-message.constants';
import { CandidateNewsDebounceService } from 'src/engine/core-modules/recruiter-agent/services/candidate-news-debounce.service';
import { type LaneEvent } from 'src/engine/core-modules/recruiter-agent/types/lane-event.type';
import { UserWorkspaceEntity } from 'src/engine/core-modules/user-workspace/user-workspace.entity';
import { WhatsappAgentRouterService } from 'src/engine/core-modules/whatsapp-agent/whatsapp-agent-router.service';
import { AgentChatService } from 'src/engine/metadata-modules/ai/ai-chat/services/agent-chat.service';
import { getWorkspaceSchemaName } from 'src/engine/workspace-datasource/utils/get-workspace-schema-name.util';

// An event id is remembered for a day: long enough that a retried listener or
// a replayed batch is a no-op, short enough that the key set stays small.
const EVENT_DEDUPE_TTL_MS = 24 * 60 * 60 * 1000;

const PREFIXES = {
  candidate: CANDIDATE_NEWS_PREFIX,
  client: CLIENT_NEWS_PREFIX,
} as const;

// D4: what happens in the candidate and client chats reaches the project
// thread of the project's recruiter, grouped into one agent turn
@Injectable()
export class LaneNewsService {
  private readonly logger = new Logger(LaneNewsService.name);

  constructor(
    private readonly candidateNewsDebounceService: CandidateNewsDebounceService,
    private readonly agentChatService: AgentChatService,
    private readonly whatsappAgentRouterService: WhatsappAgentRouterService,
    @InjectRepository(UserWorkspaceEntity)
    private readonly userWorkspaceRepository: Repository<UserWorkspaceEntity>,
    @InjectDataSource()
    private readonly dataSource: DataSource,
    @InjectCacheStorage(CacheStorageNamespace.EngineOutreachCommand)
    private readonly cache: CacheStorageService,
  ) {}

  // Returns false when there is no recruiter or project thread to tell
  async publish({
    workspaceId,
    projectId,
    lane,
    events,
  }: {
    workspaceId: string;
    projectId: string;
    lane: keyof typeof PREFIXES;
    events: LaneEvent[];
  }): Promise<boolean> {
    const fresh = await this.dropSeenEvents(workspaceId, lane, events);

    if (fresh.length === 0) {
      return true;
    }

    const userWorkspace = await this.findProjectRecruiter(
      workspaceId,
      projectId,
    );

    if (!userWorkspace) {
      return false;
    }

    const route = await this.whatsappAgentRouterService.routeToProject({
      workspaceId,
      userWorkspace,
      projectId,
      routedBy: 'agent',
    });

    if (!route.project) {
      return false;
    }

    const lines = fresh.map((event) => `${PREFIXES[lane]} ${event.text}`);

    if (fresh.some((event) => !event.isQuiet)) {
      await this.candidateNewsDebounceService.enqueueTurn({
        workspaceId,
        userWorkspaceId: userWorkspace.id,
        threadId: route.threadId,
        lines,
      });

      return true;
    }

    await this.agentChatService.addMessage({
      threadId: route.threadId,
      workspaceId,
      uiMessage: {
        role: 'user',
        parts: [
          {
            type: 'text',
            text: `${lines.join('\n')} (automatic note, no reply needed)`,
          },
        ],
      },
    });

    return true;
  }

  private async dropSeenEvents(
    workspaceId: string,
    lane: keyof typeof PREFIXES,
    events: LaneEvent[],
  ): Promise<LaneEvent[]> {
    const fresh: LaneEvent[] = [];

    for (const event of events) {
      const claimed = await this.cache.setIfAbsent(
        `${lane}-lane-event:${workspaceId}:${event.id}`,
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
    const schema = getWorkspaceSchemaName(workspaceId);
    const rows: Array<{ userId: string | null }> = await this.dataSource.query(
      `SELECT wm."userId" FROM "${schema}"."_project" p
       JOIN "${schema}"."workspaceMember" wm ON wm.id = p."recruiterId"
       WHERE p.id = $1 AND p."deletedAt" IS NULL LIMIT 1`,
      [projectId],
    );
    const userId = rows[0]?.userId;

    if (!userId) {
      this.logger.log(
        `Project ${projectId} is deleted or has no recruiter; news not posted`,
      );

      return null;
    }

    return this.userWorkspaceRepository.findOne({
      where: { userId, workspaceId },
    });
  }
}
