import { Injectable, Logger } from '@nestjs/common';
import { OnEvent } from '@nestjs/event-emitter';

import { InjectMessageQueue } from 'src/engine/core-modules/message-queue/decorators/message-queue.decorator';
import { MessageQueue } from 'src/engine/core-modules/message-queue/message-queue.constants';
import { MessageQueueService } from 'src/engine/core-modules/message-queue/services/message-queue.service';
import {
  RESUME_WHATSAPP_AGENT_AUTOMATION_JOB,
  WHATSAPP_AGENT_CREDENTIAL_SAVED_EVENT,
  WHATSAPP_AGENT_NAUKRI_MFA_APPROVED_EVENT,
} from 'src/engine/core-modules/whatsapp-agent/whatsapp-agent-automation.constants';
import { type WhatsappAgentAutomationEvent } from 'src/engine/core-modules/whatsapp-agent/whatsapp-agent-automation.types';

@Injectable()
export class WhatsappAgentAutomationListener {
  private readonly logger = new Logger(WhatsappAgentAutomationListener.name);

  constructor(
    @InjectMessageQueue(MessageQueue.aiStreamQueue)
    private readonly messageQueueService: MessageQueueService,
  ) {}

  @OnEvent(WHATSAPP_AGENT_CREDENTIAL_SAVED_EVENT)
  async onCredentialSaved(event: WhatsappAgentAutomationEvent): Promise<void> {
    await this.enqueueResume(event);
  }

  @OnEvent(WHATSAPP_AGENT_NAUKRI_MFA_APPROVED_EVENT)
  async onNaukriMfaApproved(
    event: WhatsappAgentAutomationEvent,
  ): Promise<void> {
    await this.enqueueResume(event);
  }

  private async enqueueResume(
    event: WhatsappAgentAutomationEvent,
  ): Promise<void> {
    if (!event.threadId) {
      this.logger.warn(
        `Skipped authentication continuation without a thread (reason=${event.reason})`,
      );

      return;
    }

    try {
      await this.messageQueueService.add<WhatsappAgentAutomationEvent>(
        RESUME_WHATSAPP_AGENT_AUTOMATION_JOB,
        event,
        { id: `resume-whatsapp-agent-${event.eventId}` },
      );
    } catch (error) {
      this.logger.error(
        `Could not queue authentication continuation for thread ${event.threadId}: ${error instanceof Error ? error.message : String(error)}`,
      );
      throw error;
    }
  }
}
