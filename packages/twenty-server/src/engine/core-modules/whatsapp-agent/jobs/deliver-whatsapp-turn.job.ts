import { Logger, Scope } from '@nestjs/common';

import { Process } from 'src/engine/core-modules/message-queue/decorators/process.decorator';
import { Processor } from 'src/engine/core-modules/message-queue/decorators/processor.decorator';
import { MessageQueue } from 'src/engine/core-modules/message-queue/message-queue.constants';
import { DELIVER_WHATSAPP_TURN_JOB_NAME } from 'src/engine/core-modules/whatsapp-agent/jobs/deliver-whatsapp-turn-job-name.constant';
import { type DeliverWhatsappTurnJobData } from 'src/engine/core-modules/whatsapp-agent/jobs/deliver-whatsapp-turn-job.types';
import { WhatsappAgentService } from 'src/engine/core-modules/whatsapp-agent/whatsapp-agent.service';
import { runInChatSimulation } from 'src/engine/core-modules/whatsapp-agent/whatsapp-simulation-context';

// A turn that outlives the webhook handler's hold window is handed here. The
// handler has already acknowledged the message, so this job is what keeps the
// reply from being dropped when the turn runs long.
@Processor({ queueName: MessageQueue.aiStreamQueue, scope: Scope.REQUEST })
export class DeliverWhatsappTurnJob {
  private readonly logger = new Logger(DeliverWhatsappTurnJob.name);

  constructor(private readonly whatsappAgentService: WhatsappAgentService) {}

  @Process(DELIVER_WHATSAPP_TURN_JOB_NAME)
  async handle(data: DeliverWhatsappTurnJobData): Promise<void> {
    try {
      const deliver = () =>
        this.whatsappAgentService.deliverTurn({
          workspaceId: data.workspaceId,
          userWorkspaceId: data.userWorkspaceId,
          threadId: data.threadId,
          since: new Date(data.since),
          deadline: new Date(data.deadline),
          replyToMessageId: data.replyToMessageId,
          routedBy: data.routedBy,
          turnStreamId: data.turnStreamId ?? null,
        });

      if (data.simulation) {
        await runInChatSimulation(deliver, { phone: data.phone ?? null });
      } else {
        await deliver();
      }
    } catch (error) {
      this.logger.error(
        `Failed to deliver WhatsApp turn for thread ${data.threadId}: ${error instanceof Error ? error.message : String(error)}`,
      );
      throw error;
    }
  }
}
