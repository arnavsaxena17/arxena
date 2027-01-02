import { Injectable, Logger } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import { InjectDataSource, InjectRepository } from '@nestjs/typeorm';

import { CANDIDATE_CONVERSATION_STATUS_DEFINITIONS } from 'twenty-shared/arx';
import { WorkspaceActivationStatus } from 'twenty-shared/workspace';
import { DataSource, Repository } from 'typeorm';

import {
  type EngagedCandidateJobData,
  EngagedCandidateProcessor,
} from 'src/engine/core-modules/arx-chat/services/candidate-engagement/engaged-candidate-processor.job';
import { isChatKilled } from 'src/engine/core-modules/arx-chat/utils/chat-kill-switch.util';
import { InjectCacheStorage } from 'src/engine/core-modules/cache-storage/decorators/cache-storage.decorator';
import { CacheStorageService } from 'src/engine/core-modules/cache-storage/services/cache-storage.service';
import { CacheStorageNamespace } from 'src/engine/core-modules/cache-storage/types/cache-storage-namespace.enum';
import { InjectMessageQueue } from 'src/engine/core-modules/message-queue/decorators/message-queue.decorator';
import { MessageQueue } from 'src/engine/core-modules/message-queue/message-queue.constants';
import { MessageQueueService } from 'src/engine/core-modules/message-queue/services/message-queue.service';
import { CandidateLaneService } from 'src/engine/core-modules/recruiter-agent/services/candidate-lane.service';
import { WorkspaceEntity } from 'src/engine/core-modules/workspace/workspace.entity';
import { getWorkspaceSchemaName } from 'src/engine/workspace-datasource/utils/get-workspace-schema-name.util';

const MAX_ATTEMPTS = 2;
const LOOK_BACK_DAYS = 7;
const ATTEMPTS_TTL_MS = (LOOK_BACK_DAYS + 1) * 24 * 60 * 60 * 1000;
// Just under the interval, so the next run can claim again
const SWEEP_CLAIM_MS = 9 * 60 * 1000;

// Finds candidates who replied after their status was last saved, and has the
// chat save it. This is the backup for the check after each reply, which a
// crash or a model error can skip.
@Injectable()
export class CandidateStatusSweepService {
  private readonly logger = new Logger(CandidateStatusSweepService.name);

  constructor(
    @InjectMessageQueue(MessageQueue.engagedCandidateProcessingQueue)
    private readonly messageQueueService: MessageQueueService,
    private readonly candidateLaneService: CandidateLaneService,
    @InjectRepository(WorkspaceEntity)
    private readonly workspaceRepository: Repository<WorkspaceEntity>,
    @InjectDataSource()
    private readonly dataSource: DataSource,
    @InjectCacheStorage(CacheStorageNamespace.EngineRecruiterAgent)
    private readonly cache: CacheStorageService,
  ) {}

  @Cron(CronExpression.EVERY_10_MINUTES, { name: 'candidate-status-sweep' })
  async sweep(): Promise<void> {
    // The chat drops its jobs while killed, which would use up the attempts
    if (isChatKilled('outbound') || isChatKilled('inbound')) {
      return;
    }

    // The server and the worker both run this schedule
    if (
      !(await this.cache.setIfAbsent(
        'candidate-status-sweep',
        true,
        SWEEP_CLAIM_MS,
      ))
    ) {
      return;
    }

    const workspaces = await this.workspaceRepository.find({
      select: ['id'],
      where: { activationStatus: WorkspaceActivationStatus.ACTIVE },
    });

    for (const { id: workspaceId } of workspaces) {
      try {
        for (const owed of await this.findOwed(workspaceId)) {
          await this.settle(workspaceId, owed.candidateId, owed.repliedAt);
        }
      } catch (error) {
        // A workspace without the recruiting tables must not stop the others
        this.logger.warn(
          `Candidate status sweep skipped workspace ${workspaceId}: ${error instanceof Error ? error.message : String(error)}`,
        );
      }
    }
  }

  private async settle(
    workspaceId: string,
    candidateId: string,
    repliedAt: Date,
  ): Promise<void> {
    const statusOwedSince = repliedAt.toISOString();
    const key = `candidate-status-attempts:${candidateId}:${statusOwedSince}`;
    const attempts = (await this.cache.get<number>(key)) ?? 0;

    if (attempts >= MAX_ATTEMPTS) {
      await this.candidateLaneService.setConversationStatus({
        workspaceId,
        candidateIds: [candidateId],
        status: 'NEEDS_RECRUITER',
        rejectionReason:
          'They replied, but the chat could not save where things stand. Read their last message.',
        source: 'system',
      });

      return;
    }

    await this.cache.set(key, attempts + 1, ATTEMPTS_TTL_MS);
    await this.messageQueueService.add<EngagedCandidateJobData>(
      EngagedCandidateProcessor.name,
      { candidateId, workspaceId, timestamp: Date.now(), statusOwedSince },
    );
  }

  // A row saved in the last ten minutes may still be on its way to an answer.
  // No statusSetAt means the chat is older than that field, so nothing is known.
  private async findOwed(
    workspaceId: string,
  ): Promise<Array<{ candidateId: string; repliedAt: Date }>> {
    const schema = getWorkspaceSchemaName(workspaceId);

    return this.dataSource.query(
      `SELECT candidate.id AS "candidateId", reply."repliedAt"
       FROM (
         SELECT message."candidateId",
           MAX(COALESCE((turn->>'timestamp')::timestamptz, message."createdAt")) AS "repliedAt"
         FROM "${schema}"."_chatMessage" message
         CROSS JOIN LATERAL jsonb_array_elements(
           CASE WHEN jsonb_typeof(message."messageObj") = 'array'
             THEN message."messageObj" ELSE '[]'::jsonb END
         ) turn
         WHERE message."deletedAt" IS NULL
           AND message."updatedAt" > now() - make_interval(days => $1)
           AND message.name NOT IN ('agentInstruction', 'botMessage')
           AND turn->>'role' = 'user'
         GROUP BY message."candidateId"
         HAVING MAX(message."updatedAt") < now() - interval '10 minutes'
       ) reply
       JOIN "${schema}"."_candidate" candidate ON candidate.id = reply."candidateId"
       JOIN "${schema}"."_project" project ON project.id = candidate."projectId"
       WHERE candidate."deletedAt" IS NULL
         AND project."deletedAt" IS NULL
         AND project."isActive" IS TRUE
         AND candidate."candidateFlags"->>'startChat' = 'true'
         AND candidate."candidateFlags"->>'stopChat' IS DISTINCT FROM 'true'
         AND COALESCE(candidate."candConversationStatus"::text, '') <> ALL($2::text[])
         AND reply."repliedAt" > now() - make_interval(days => $1)
         AND reply."repliedAt" > (candidate."candidateFlags"->>'statusSetAt')::timestamptz`,
      [
        LOOK_BACK_DAYS,
        CANDIDATE_CONVERSATION_STATUS_DEFINITIONS.filter(
          ({ isTerminal }) => isTerminal,
        ).map(({ value }) => value),
      ],
    );
  }
}
