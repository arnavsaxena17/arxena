import { Injectable, Logger } from '@nestjs/common';
import { InjectDataSource, InjectRepository } from '@nestjs/typeorm';

import { DataSource, Repository } from 'typeorm';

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
    const news = classifyCandidateNews(before, after);

    if (news.length === 0 || !after?.projectId) {
      return;
    }

    const userWorkspace = await this.findProjectRecruiter(
      workspaceId,
      after.projectId,
    );

    if (!userWorkspace) {
      return;
    }

    const route = await this.whatsappAgentRouterService.routeToProject({
      workspaceId,
      userWorkspace,
      projectId: after.projectId,
      routedBy: 'agent',
    });

    if (!route.project) {
      return;
    }

    const turnLines = news
      .filter((item) => item.kind === 'turn')
      .map((item) => item.line);
    const noteLines = news
      .filter((item) => item.kind === 'note')
      .map((item) => item.line);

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
