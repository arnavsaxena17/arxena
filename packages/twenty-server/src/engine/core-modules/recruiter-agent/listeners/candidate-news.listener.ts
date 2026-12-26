import { Injectable, Logger } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';

import {
  type ObjectRecordCreateEvent,
  type ObjectRecordUpdateEvent,
} from 'twenty-shared/database-events';
import { DataSource } from 'typeorm';

import { OnDatabaseBatchEvent } from 'src/engine/api/graphql/graphql-query-runner/decorators/on-database-batch-event.decorator';
import { DatabaseEventAction } from 'src/engine/api/graphql/graphql-query-runner/enums/database-event-action';
import { LaneNewsService } from 'src/engine/core-modules/recruiter-agent/services/lane-news.service';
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

// D4: tells the main agent what changed on a candidate, however it changed.
// It reports facts and acts on none of them.
@Injectable()
export class CandidateNewsListener {
  private readonly logger = new Logger(CandidateNewsListener.name);

  constructor(
    private readonly laneNewsService: LaneNewsService,
    @InjectDataSource()
    private readonly dataSource: DataSource,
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
        const rows: Array<{ name: string | null; projectId: string | null }> =
          await this.dataSource.query(
            `SELECT name, "projectId"
             FROM "${getWorkspaceSchemaName(payload.workspaceId)}"."_candidate"
             WHERE id = $1 AND "deletedAt" IS NULL LIMIT 1`,
            [targetCandidateId],
          );
        const candidate = rows[0];

        if (candidate?.projectId) {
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
