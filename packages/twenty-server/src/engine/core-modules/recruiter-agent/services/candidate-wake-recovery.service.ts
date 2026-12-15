import {
  Injectable,
  Logger,
  type OnApplicationBootstrap,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';

import { WorkspaceActivationStatus } from 'twenty-shared/workspace';
import { Repository } from 'typeorm';

import { CandidateLaneService } from 'src/engine/core-modules/recruiter-agent/services/candidate-lane.service';
import { WorkspaceEntity } from 'src/engine/core-modules/workspace/workspace.entity';

// Candidate wake-ups are delayed jobs in Redis, and nothing re-queued them
// after a flush, so a nudge or an interview reminder could disappear without a
// trace. This mirrors AgentTaskWakeRecoveryService for the candidate lane.

@Injectable()
export class CandidateWakeRecoveryService implements OnApplicationBootstrap {
  private readonly logger = new Logger(CandidateWakeRecoveryService.name);

  constructor(
    private readonly candidateLaneService: CandidateLaneService,
    @InjectRepository(WorkspaceEntity)
    private readonly workspaceRepository: Repository<WorkspaceEntity>,
  ) {}

  onApplicationBootstrap(): void {
    if (process.env.DISABLE_CANDIDATE_WAKE_RECOVERY === 'true') {
      return;
    }

    void this.recover()
      .then((queued) => {
        if (queued > 0) {
          this.logger.log(`Re-queued ${queued} candidate wake(s)`);
        }
      })
      .catch((error) => {
        this.logger.error(
          `Candidate wake recovery failed: ${error instanceof Error ? error.message : String(error)}`,
        );
      });
  }

  private async recover(): Promise<number> {
    const workspaces = await this.workspaceRepository.find({
      select: ['id'],
      where: { activationStatus: WorkspaceActivationStatus.ACTIVE },
    });
    let queued = 0;

    for (const workspace of workspaces) {
      try {
        queued += await this.candidateLaneService.recoverPendingWakes(
          workspace.id,
        );
      } catch (error) {
        // A workspace without the candidate table must not stop the others
        this.logger.warn(
          `Candidate wake recovery skipped workspace ${workspace.id}: ${error instanceof Error ? error.message : String(error)}`,
        );
      }
    }

    return queued;
  }
}
