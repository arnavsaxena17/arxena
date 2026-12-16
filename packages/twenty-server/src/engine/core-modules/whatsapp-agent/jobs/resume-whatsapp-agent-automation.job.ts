import { Logger, Scope } from '@nestjs/common';

import { Process } from 'src/engine/core-modules/message-queue/decorators/process.decorator';
import { Processor } from 'src/engine/core-modules/message-queue/decorators/processor.decorator';
import { MessageQueue } from 'src/engine/core-modules/message-queue/message-queue.constants';
import { RESUME_WHATSAPP_AGENT_AUTOMATION_JOB } from 'src/engine/core-modules/whatsapp-agent/whatsapp-agent-automation.constants';
import { type ResumeWhatsappAgentAutomationJobData } from 'src/engine/core-modules/whatsapp-agent/whatsapp-agent-automation.types';
import { WhatsappAgentService } from 'src/engine/core-modules/whatsapp-agent/whatsapp-agent.service';

@Processor({ queueName: MessageQueue.aiStreamQueue, scope: Scope.REQUEST })
export class ResumeWhatsappAgentAutomationJob {
  private readonly logger = new Logger(ResumeWhatsappAgentAutomationJob.name);

  constructor(private readonly whatsappAgentService: WhatsappAgentService) {}

  @Process(RESUME_WHATSAPP_AGENT_AUTOMATION_JOB)
  async handle(data: ResumeWhatsappAgentAutomationJobData): Promise<void> {
    try {
      await this.whatsappAgentService.resumeAfterAutomationEvent(data);
    } catch (error) {
      this.logger.error(
        `Failed to resume WhatsApp agent thread ${data.threadId}: ${error instanceof Error ? error.message : String(error)}`,
      );
      throw error;
    }
  }
}
