import { Logger, Scope } from '@nestjs/common';

import { Process } from 'src/engine/core-modules/message-queue/decorators/process.decorator';
import { Processor } from 'src/engine/core-modules/message-queue/decorators/processor.decorator';
import { MessageQueue } from 'src/engine/core-modules/message-queue/message-queue.constants';
import { AGENT_TASK_WAKE_JOB_NAME } from 'src/engine/core-modules/recruiter-agent/constants/recruiter-agent-job-names.constant';
import { AgentTaskWakeService } from 'src/engine/core-modules/recruiter-agent/services/agent-task-wake.service';
import { type AgentTaskWakeJobData } from 'src/engine/core-modules/recruiter-agent/types/recruiter-agent-job-data.type';

// C3: wakes the agent on a task it scheduled for itself
@Processor({ queueName: MessageQueue.aiStreamQueue, scope: Scope.REQUEST })
export class AgentTaskWakeJob {
  private readonly logger = new Logger(AgentTaskWakeJob.name);

  constructor(private readonly agentTaskWakeService: AgentTaskWakeService) {}

  @Process(AGENT_TASK_WAKE_JOB_NAME)
  async handle(data: AgentTaskWakeJobData): Promise<void> {
    try {
      await this.agentTaskWakeService.handleWake(data);
    } catch (error) {
      this.logger.error(
        `Task wake failed for ${data.taskId}: ${error instanceof Error ? error.message : String(error)}`,
      );
      throw error;
    }
  }
}
