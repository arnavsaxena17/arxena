import { Scope } from '@nestjs/common';

import { Process } from 'src/engine/core-modules/message-queue/decorators/process.decorator';
import { Processor } from 'src/engine/core-modules/message-queue/decorators/processor.decorator';
import { MessageQueue } from 'src/engine/core-modules/message-queue/message-queue.constants';
import { RECRUITER_AGENT_TURN_JOB_NAME } from 'src/engine/core-modules/recruiter-agent/constants/recruiter-agent-job-names.constant';
import { type RecruiterAgentTurnJobData } from 'src/engine/core-modules/recruiter-agent/types/recruiter-agent-job-data.type';
import { WhatsappAgentService } from 'src/engine/core-modules/whatsapp-agent/whatsapp-agent.service';

// A main-agent turn started by an event rather than the recruiter (D4). It
// runs in the worker because delivering the reply waits on the turn.
@Processor({ queueName: MessageQueue.aiStreamQueue, scope: Scope.REQUEST })
export class RecruiterAgentTurnJob {
  constructor(private readonly whatsappAgentService: WhatsappAgentService) {}

  @Process(RECRUITER_AGENT_TURN_JOB_NAME)
  async handle(data: RecruiterAgentTurnJobData): Promise<void> {
    await this.whatsappAgentService.runAgentTurn(data);
  }
}
