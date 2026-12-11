import { Logger, Scope } from '@nestjs/common';

import { Process } from 'src/engine/core-modules/message-queue/decorators/process.decorator';
import { Processor } from 'src/engine/core-modules/message-queue/decorators/processor.decorator';
import { MessageQueue } from 'src/engine/core-modules/message-queue/message-queue.constants';
import { CANDIDATE_WAKE_JOB_NAME } from 'src/engine/core-modules/recruiter-agent/constants/recruiter-agent-job-names.constant';
import { CandidateLaneService } from 'src/engine/core-modules/recruiter-agent/services/candidate-lane.service';
import { type CandidateWakeJobData } from 'src/engine/core-modules/recruiter-agent/types/recruiter-agent-job-data.type';

// D7: a follow-up the candidate lane owes a candidate
@Processor({
  queueName: MessageQueue.candidateEngagementQueue,
  scope: Scope.REQUEST,
})
export class CandidateWakeJob {
  private readonly logger = new Logger(CandidateWakeJob.name);

  constructor(private readonly candidateLaneService: CandidateLaneService) {}

  @Process(CANDIDATE_WAKE_JOB_NAME)
  async handle(data: CandidateWakeJobData): Promise<void> {
    try {
      await this.candidateLaneService.handleWake(data);
    } catch (error) {
      this.logger.error(
        `Candidate wake ${data.kind} failed for ${data.candidateId}: ${error instanceof Error ? error.message : String(error)}`,
      );
      throw error;
    }
  }
}
