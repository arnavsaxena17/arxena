import { Scope } from '@nestjs/common';

import { Process } from 'src/engine/core-modules/message-queue/decorators/process.decorator';
import { Processor } from 'src/engine/core-modules/message-queue/decorators/processor.decorator';
import { MessageQueue } from 'src/engine/core-modules/message-queue/message-queue.constants';
import { PROJECT_REVIEW_JOB_NAME } from 'src/engine/core-modules/recruiter-agent/constants/recruiter-agent-job-names.constant';
import { ProjectReviewService } from 'src/engine/core-modules/recruiter-agent/services/project-review.service';
import { type ProjectReviewJobData } from 'src/engine/core-modules/recruiter-agent/types/recruiter-agent-job-data.type';

@Processor({ queueName: MessageQueue.aiStreamQueue, scope: Scope.REQUEST })
export class ProjectReviewJob {
  constructor(private readonly projectReviewService: ProjectReviewService) {}

  @Process(PROJECT_REVIEW_JOB_NAME)
  async handle(data: ProjectReviewJobData): Promise<void> {
    await this.projectReviewService.review(data);
  }
}
