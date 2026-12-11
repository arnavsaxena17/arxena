import { Injectable, Logger } from '@nestjs/common';

import { type ObjectRecordUpdateEvent } from 'twenty-shared/database-events';

import { OnDatabaseBatchEvent } from 'src/engine/api/graphql/graphql-query-runner/decorators/on-database-batch-event.decorator';
import { DatabaseEventAction } from 'src/engine/api/graphql/graphql-query-runner/enums/database-event-action';
import { CandidateNewsService } from 'src/engine/core-modules/recruiter-agent/services/candidate-news.service';
import { type CandidateNewsSnapshot } from 'src/engine/core-modules/recruiter-agent/utils/classify-candidate-news.util';
import { WorkspaceEventBatch } from 'src/engine/workspace-event-emitter/types/workspace-event-batch.type';

const WATCHED_FIELDS = new Set([
  'status',
  'candConversationStatus',
  'candidateFlags',
]);

// D4: the project thread hears back from candidate chats through this one
// listener
@Injectable()
export class CandidateNewsListener {
  private readonly logger = new Logger(CandidateNewsListener.name);

  constructor(private readonly candidateNewsService: CandidateNewsService) {}

  @OnDatabaseBatchEvent('candidate', DatabaseEventAction.UPDATED)
  async handleCandidateUpdated(
    payload: WorkspaceEventBatch<
      ObjectRecordUpdateEvent<CandidateNewsSnapshot>
    >,
  ): Promise<void> {
    for (const event of payload.events) {
      const updatedFields = event.properties?.updatedFields ?? [];

      if (!updatedFields.some((field) => WATCHED_FIELDS.has(field))) {
        continue;
      }

      try {
        await this.candidateNewsService.handleCandidateChange({
          workspaceId: payload.workspaceId,
          before: event.properties?.before,
          after: event.properties?.after
            ? { ...event.properties.after, id: event.recordId }
            : undefined,
        });
      } catch (error) {
        this.logger.error(
          `Candidate news failed for ${event.recordId}: ${error instanceof Error ? error.message : String(error)}`,
        );
      }
    }
  }
}
