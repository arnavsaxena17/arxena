import { Injectable, Logger } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';

import { type ObjectRecordCreateEvent } from 'twenty-shared/database-events';
import { DataSource } from 'typeorm';

import { OnDatabaseBatchEvent } from 'src/engine/api/graphql/graphql-query-runner/decorators/on-database-batch-event.decorator';
import { DatabaseEventAction } from 'src/engine/api/graphql/graphql-query-runner/enums/database-event-action';
import { CandidateFitmentService } from 'src/engine/core-modules/recruiter-agent/services/candidate-fitment.service';
import { WorkspaceEventBatch } from 'src/engine/workspace-event-emitter/types/workspace-event-batch.type';
import { getWorkspaceSchemaName } from 'src/engine/workspace-datasource/utils/get-workspace-schema-name.util';

type AttachmentRecord = {
  id?: string;
  name?: string | null;
  targetCandidateId?: string | null;
};

// A CV is an attachment on the candidate. Watching the attachment rather than
// the upload path catches every way a CV arrives: the extension, the chat, a
// manual upload. The re-score reads the file itself, so this listener only
// needs the candidate id.
@Injectable()
export class CandidateCvFitmentListener {
  private readonly logger = new Logger(CandidateCvFitmentListener.name);

  constructor(
    private readonly candidateFitmentService: CandidateFitmentService,
    @InjectDataSource()
    private readonly dataSource: DataSource,
  ) {}

  @OnDatabaseBatchEvent('attachment', DatabaseEventAction.CREATED)
  async handleAttachmentCreated(
    payload: WorkspaceEventBatch<ObjectRecordCreateEvent<AttachmentRecord>>,
  ): Promise<void> {
    for (const event of payload.events) {
      const candidateId = event.properties?.after?.targetCandidateId;

      if (!candidateId) {
        continue;
      }

      const projectId = await this.findProjectId(
        payload.workspaceId,
        candidateId,
      );

      if (!projectId) {
        continue;
      }

      try {
        await this.candidateFitmentService.rescoreCandidate({
          workspaceId: payload.workspaceId,
          projectId,
          candidateId,
          stage: 'cv',
        });
      } catch (error) {
        // A CV that cannot be re-scored must not fail the upload
        this.logger.warn(
          `CV fitment re-score failed for candidate ${candidateId}: ${error instanceof Error ? error.message : String(error)}`,
        );
      }
    }
  }

  private async findProjectId(
    workspaceId: string,
    candidateId: string,
  ): Promise<string | null> {
    const rows: Array<{ projectId: string | null }> =
      await this.dataSource.query(
        `SELECT "projectId" FROM "${getWorkspaceSchemaName(workspaceId)}"."_candidate"
         WHERE id = $1 AND "deletedAt" IS NULL LIMIT 1`,
        [candidateId],
      );

    return rows[0]?.projectId ?? null;
  }
}
