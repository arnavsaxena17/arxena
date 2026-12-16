import { Logger, Scope } from '@nestjs/common';

import { Process } from 'src/engine/core-modules/message-queue/decorators/process.decorator';
import { Processor } from 'src/engine/core-modules/message-queue/decorators/processor.decorator';
import { MessageQueue } from 'src/engine/core-modules/message-queue/message-queue.constants';
import { DELIVER_RESUMED_WHATSAPP_TURN_JOB_NAME } from 'src/engine/core-modules/recruiter-agent/constants/recruiter-agent-job-names.constant';
import { type DeliverResumedWhatsappTurnJobData } from 'src/engine/core-modules/recruiter-agent/types/recruiter-agent-job-data.type';
import { WhatsappAgentService } from 'src/engine/core-modules/whatsapp-agent/whatsapp-agent.service';
import { runInChatSimulation } from 'src/engine/core-modules/whatsapp-agent/whatsapp-simulation-context';

// A wait_for_duration turn resumes on its own, long after the webhook handler
// that started it has returned. This job waits for the resumed text and sends
// it to WhatsApp, so a deliberate pause never drops the reply.
@Processor({ queueName: MessageQueue.aiStreamQueue, scope: Scope.REQUEST })
export class DeliverResumedWhatsappTurnJob {
  private readonly logger = new Logger(DeliverResumedWhatsappTurnJob.name);

  constructor(private readonly whatsappAgentService: WhatsappAgentService) {}

  @Process(DELIVER_RESUMED_WHATSAPP_TURN_JOB_NAME)
  async handle(data: DeliverResumedWhatsappTurnJobData): Promise<void> {
    try {
      const deliver = () =>
        this.whatsappAgentService.deliverResumedTurn({
          workspaceId: data.workspaceId,
          userWorkspaceId: data.userWorkspaceId,
          threadId: data.threadId,
          since: new Date(data.since),
        });

      if (data.simulation) {
        await runInChatSimulation(deliver, { phone: data.phone ?? null });
      } else {
        await deliver();
      }
    } catch (error) {
      this.logger.error(
        `Failed to deliver resumed WhatsApp turn for thread ${data.threadId}: ${error instanceof Error ? error.message : String(error)}`,
      );
      throw error;
    }
  }
}
