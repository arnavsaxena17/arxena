import { Injectable, Logger } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';

import {
  type ObjectRecordCreateEvent,
  type ObjectRecordUpdateEvent,
} from 'twenty-shared/database-events';
import { DataSource } from 'typeorm';

import { OnDatabaseBatchEvent } from 'src/engine/api/graphql/graphql-query-runner/decorators/on-database-batch-event.decorator';
import { DatabaseEventAction } from 'src/engine/api/graphql/graphql-query-runner/enums/database-event-action';
import { canBeResumeFileName } from 'src/engine/core-modules/arx-chat/utils/attachment-processes';
import { InjectMessageQueue } from 'src/engine/core-modules/message-queue/decorators/message-queue.decorator';
import { MessageQueue } from 'src/engine/core-modules/message-queue/message-queue.constants';
import { MessageQueueService } from 'src/engine/core-modules/message-queue/services/message-queue.service';
import { SCORE_CANDIDATE_CV_JOB_NAME } from 'src/engine/core-modules/recruiter-agent/constants/recruiter-agent-job-names.constant';
import { LaneNewsService } from 'src/engine/core-modules/recruiter-agent/services/lane-news.service';
import { type ScoreCandidateCvJobData } from 'src/engine/core-modules/recruiter-agent/types/recruiter-agent-job-data.type';
import {
  type CandidateSnapshot,
  describeCandidateChange,
} from 'src/engine/core-modules/recruiter-agent/utils/describe-candidate-change.util';
import { getWorkspaceSchemaName } from 'src/engine/workspace-datasource/utils/get-workspace-schema-name.util';
import { WorkspaceEventBatch } from 'src/engine/workspace-event-emitter/types/workspace-event-batch.type';

// otherFields holds the fitment score, candidateFlags the open question and
// what became of the messages the agent asked for
const WATCHED_FIELDS = new Set([
  'candConversationStatus',
  'otherFields',
  'candidateFlags',
]);

type AttachmentRecord = {
  id?: string;
  name?: string | null;
  targetCandidateId?: string | null;
};

const RESUME_EXTENSIONS = ['.pdf', '.docx', '.doc'];

const isDocumentThatCanBeResume = (name?: string | null): boolean =>
  canBeResumeFileName(name) &&
  RESUME_EXTENSIONS.some((extension) =>
    name?.toLowerCase().endsWith(extension),
  );

// Every path that files a document as the CV names it "<person> - CV.<ext>"
const isSavedAsCv = (name?: string | null): boolean =>
  isDocumentThatCanBeResume(name) && name?.includes('CV.') === true;

// D4: tells the main agent what changed on a candidate, however it changed,
// and has a new CV scored. It acts on nothing else.
@Injectable()
export class CandidateNewsListener {
  private readonly logger = new Logger(CandidateNewsListener.name);

  constructor(
    private readonly laneNewsService: LaneNewsService,
    @InjectDataSource()
    private readonly dataSource: DataSource,
    @InjectMessageQueue(MessageQueue.aiFilteringQueue)
    private readonly messageQueueService: MessageQueueService,
  ) {}

  @OnDatabaseBatchEvent('candidate', DatabaseEventAction.UPDATED)
  async handleCandidateUpdated(
    payload: WorkspaceEventBatch<ObjectRecordUpdateEvent<CandidateSnapshot>>,
  ): Promise<void> {
    for (const { properties, recordId } of payload.events) {
      if (
        !(properties?.updatedFields ?? []).some((field) =>
          WATCHED_FIELDS.has(field),
        ) ||
        !properties?.after?.projectId
      ) {
        continue;
      }

      const event = describeCandidateChange(properties.before, {
        ...properties.after,
        id: recordId,
      });

      if (event) {
        await this.publish(
          payload.workspaceId,
          properties.after.projectId,
          event,
        );
      }
    }
  }

  // Every way a CV can arrive ends as an attachment: the chat, the extension,
  // a manual upload
  @OnDatabaseBatchEvent('attachment', DatabaseEventAction.CREATED)
  async handleAttachmentCreated(
    payload: WorkspaceEventBatch<ObjectRecordCreateEvent<AttachmentRecord>>,
  ): Promise<void> {
    for (const { properties, recordId } of payload.events) {
      const { targetCandidateId, name } = properties?.after ?? {};

      if (!targetCandidateId) {
        continue;
      }

      try {
        const candidate = await this.findCandidate(
          payload.workspaceId,
          targetCandidateId,
        );

        if (candidate?.projectId) {
          // A file sent in a chat can be anything until the chat files it as
          // the CV, which renames it
          if (
            isSavedAsCv(name) ||
            (!candidate.candConversationStatus &&
              isDocumentThatCanBeResume(name))
          ) {
            await this.queueCvScore({
              workspaceId: payload.workspaceId,
              projectId: candidate.projectId,
              candidateId: targetCandidateId,
            });
          }

          await this.publish(payload.workspaceId, candidate.projectId, {
            id: `attachment:${recordId}`,
            text: `${candidate.name?.trim() || 'A candidate'} (candidateId: ${targetCandidateId}): the file "${name ?? 'unnamed'}" was added to their record.`,
          });
        }
      } catch (error) {
        this.logger.warn(
          `Could not report a file on candidate ${targetCandidateId}: ${error instanceof Error ? error.message : String(error)}`,
        );
      }
    }
  }

  @OnDatabaseBatchEvent('attachment', DatabaseEventAction.UPDATED)
  async handleAttachmentRenamed(
    payload: WorkspaceEventBatch<ObjectRecordUpdateEvent<AttachmentRecord>>,
  ): Promise<void> {
    for (const { properties } of payload.events) {
      const { targetCandidateId, name } = properties?.after ?? {};

      if (
        !targetCandidateId ||
        !(properties?.updatedFields ?? []).includes('name') ||
        !isSavedAsCv(name)
      ) {
        continue;
      }

      try {
        const candidate = await this.findCandidate(
          payload.workspaceId,
          targetCandidateId,
        );

        if (candidate?.projectId) {
          await this.queueCvScore({
            workspaceId: payload.workspaceId,
            projectId: candidate.projectId,
            candidateId: targetCandidateId,
          });
        }
      } catch (error) {
        this.logger.warn(
          `Could not look up candidate ${targetCandidateId} to score their CV: ${error instanceof Error ? error.message : String(error)}`,
        );
      }
    }
  }

  private async findCandidate(workspaceId: string, candidateId: string) {
    const rows: Array<{
      name: string | null;
      projectId: string | null;
      candConversationStatus: string | null;
    }> = await this.dataSource.query(
      `SELECT name, "projectId", "candConversationStatus"
       FROM "${getWorkspaceSchemaName(workspaceId)}"."_candidate"
       WHERE id = $1 AND "deletedAt" IS NULL LIMIT 1`,
      [candidateId],
    );

    return rows[0];
  }

  // A queue that is down must not cost the agent the news of the file
  private async queueCvScore(data: ScoreCandidateCvJobData): Promise<void> {
    try {
      await this.messageQueueService.add<ScoreCandidateCvJobData>(
        SCORE_CANDIDATE_CV_JOB_NAME,
        data,
      );
    } catch (error) {
      this.logger.error(
        `Could not queue the CV of candidate ${data.candidateId} for scoring: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }

  private async publish(
    workspaceId: string,
    projectId: string,
    event: Parameters<LaneNewsService['publish']>[0]['events'][number],
  ): Promise<void> {
    try {
      await this.laneNewsService.publish({
        workspaceId,
        projectId,
        lane: 'candidate',
        events: [event],
      });
    } catch (error) {
      this.logger.error(
        `Candidate news failed on project ${projectId}: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }
}
