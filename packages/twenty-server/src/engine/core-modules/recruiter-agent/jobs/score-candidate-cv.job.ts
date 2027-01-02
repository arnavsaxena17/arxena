import { Logger, Scope } from '@nestjs/common';

import { Process } from 'src/engine/core-modules/message-queue/decorators/process.decorator';
import { Processor } from 'src/engine/core-modules/message-queue/decorators/processor.decorator';
import { MessageQueue } from 'src/engine/core-modules/message-queue/message-queue.constants';
import { SCORE_CANDIDATE_CV_JOB_NAME } from 'src/engine/core-modules/recruiter-agent/constants/recruiter-agent-job-names.constant';
import { CandidateFitmentService } from 'src/engine/core-modules/recruiter-agent/services/candidate-fitment.service';
import { type ScoreCandidateCvJobData } from 'src/engine/core-modules/recruiter-agent/types/recruiter-agent-job-data.type';

// Queued so that a bulk upload of CVs is judged a few at a time
@Processor({ queueName: MessageQueue.aiFilteringQueue, scope: Scope.REQUEST })
export class ScoreCandidateCvJob {
  private readonly logger = new Logger(ScoreCandidateCvJob.name);

  constructor(
    private readonly candidateFitmentService: CandidateFitmentService,
  ) {}

  @Process(SCORE_CANDIDATE_CV_JOB_NAME)
  async handle(data: ScoreCandidateCvJobData): Promise<void> {
    const { scored, reason } =
      await this.candidateFitmentService.rescoreCandidate({
        ...data,
        requireCv: true,
      });

    if (!scored) {
      this.logger.warn(
        `The CV of candidate ${data.candidateId} was not scored: ${reason}`,
      );
    }
  }
}
