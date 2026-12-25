import { Injectable, Logger } from '@nestjs/common';

import { type ObjectRecordUpdateEvent } from 'twenty-shared/database-events';
import { getCandidateConversationStatusDefinition } from 'twenty-shared/arx';

import { OnDatabaseBatchEvent } from 'src/engine/api/graphql/graphql-query-runner/decorators/on-database-batch-event.decorator';
import { DatabaseEventAction } from 'src/engine/api/graphql/graphql-query-runner/enums/database-event-action';
import { CandidateFitmentService } from 'src/engine/core-modules/recruiter-agent/services/candidate-fitment.service';
import { CandidateNewsService } from 'src/engine/core-modules/recruiter-agent/services/candidate-news.service';
import { type CandidateNewsSnapshot } from 'src/engine/core-modules/recruiter-agent/utils/classify-candidate-news.util';
import { WorkspaceEventBatch } from 'src/engine/workspace-event-emitter/types/workspace-event-batch.type';

// otherFields is watched because a fitment re-score writes there; the
// classifier diffs only the fitment keys, so an answer write that does not move
// the score stays silent. candidateFlags is watched because a lane turn's
// outcome lives there: a turn that never reached the candidate has to reach the
// recruiter, and nothing else reports it.
const WATCHED_FIELDS = new Set([
  'candConversationStatus',
  'otherFields',
  'candidateFlags',
]);

// D4: the project thread hears back from candidate chats through this one
// listener
@Injectable()
export class CandidateNewsListener {
  private readonly logger = new Logger(CandidateNewsListener.name);

  constructor(
    private readonly candidateNewsService: CandidateNewsService,
    private readonly candidateFitmentService: CandidateFitmentService,
  ) {}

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

      const before = event.properties?.before;
      const after = event.properties?.after
        ? { ...event.properties.after, id: event.recordId }
        : undefined;

      // A terminal conversation status is a fact, not a judgement: fail the
      // fitment before the news line reads it, so the line says what moved
      await this.failFitmentForTerminalStatus({
        workspaceId: payload.workspaceId,
        before,
        after,
      });

      try {
        await this.candidateNewsService.handleCandidateChange({
          workspaceId: payload.workspaceId,
          before,
          after,
        });
      } catch (error) {
        this.logger.error(
          `Candidate news failed for ${event.recordId}: ${error instanceof Error ? error.message : String(error)}`,
        );
      }
    }
  }

  private async failFitmentForTerminalStatus({
    workspaceId,
    before,
    after,
  }: {
    workspaceId: string;
    before: CandidateNewsSnapshot | undefined;
    after: CandidateNewsSnapshot | undefined;
  }): Promise<void> {
    const status = after?.candConversationStatus ?? null;

    if (
      !after?.id ||
      !after.projectId ||
      !status ||
      status === (before?.candConversationStatus ?? null)
    ) {
      return;
    }

    if (getCandidateConversationStatusDefinition(status)?.isTerminal !== true) {
      return;
    }

    try {
      await this.candidateFitmentService.failForTerminalStatus({
        workspaceId,
        projectId: after.projectId,
        candidateId: after.id,
        status,
        rejectionReason: after.rejectionReason,
      });
    } catch (error) {
      this.logger.warn(
        `Could not fail fitment for terminal status on ${after.id}: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }
}
