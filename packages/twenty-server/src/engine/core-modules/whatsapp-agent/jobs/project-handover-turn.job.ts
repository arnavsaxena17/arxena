import { Logger, Scope } from '@nestjs/common';

import { Process } from 'src/engine/core-modules/message-queue/decorators/process.decorator';
import { Processor } from 'src/engine/core-modules/message-queue/decorators/processor.decorator';
import { MessageQueue } from 'src/engine/core-modules/message-queue/message-queue.constants';
import { PROJECT_HANDOVER_PREFIX } from 'src/engine/core-modules/recruiter-agent/constants/agent-originated-message.constants';
import { PROJECT_HANDOVER_TURN_JOB_NAME } from 'src/engine/core-modules/whatsapp-agent/jobs/project-handover-turn-job-name.constant';
import { type ProjectHandoverTurnJobData } from 'src/engine/core-modules/whatsapp-agent/jobs/project-handover-turn-job.types';
import { WhatsappAgentService } from 'src/engine/core-modules/whatsapp-agent/whatsapp-agent.service';
import { runInChatSimulation } from 'src/engine/core-modules/whatsapp-agent/whatsapp-simulation-context';

@Processor({ queueName: MessageQueue.aiStreamQueue, scope: Scope.REQUEST })
export class ProjectHandoverTurnJob {
  private readonly logger = new Logger(ProjectHandoverTurnJob.name);

  constructor(private readonly whatsappAgentService: WhatsappAgentService) {}

  @Process(PROJECT_HANDOVER_TURN_JOB_NAME)
  async handle(data: ProjectHandoverTurnJobData): Promise<void> {
    try {
      const run = () =>
        this.whatsappAgentService.runAgentTurn({
          workspaceId: data.workspaceId,
          userWorkspaceId: data.userWorkspaceId,
          threadId: data.threadId,
          text: `${PROJECT_HANDOVER_PREFIX} ${data.handover}`,
        });

      if (data.simulation) {
        await runInChatSimulation(run, { phone: data.phone ?? null });
      } else {
        await run();
      }
    } catch (error) {
      this.logger.error(
        `Project handover turn failed for thread ${data.threadId}: ${error instanceof Error ? error.message : String(error)}`,
      );
      throw error;
    }
  }
}
