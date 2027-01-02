import { Injectable } from '@nestjs/common';

import { WhatsappWebhook } from 'src/engine/core-modules/arx-chat/controllers/whatsapp-webhook.controller';
import {
  WHATSAPP_WEBHOOK_PROCESSOR_NAME,
  type WhatsappWebhookJobData,
} from 'src/engine/core-modules/arx-chat/types/whatsapp-webhook-job.types';
import { Process } from 'src/engine/core-modules/message-queue/decorators/process.decorator';
import { Processor } from 'src/engine/core-modules/message-queue/decorators/processor.decorator';
import { MessageQueue } from 'src/engine/core-modules/message-queue/message-queue.constants';

@Injectable()
@Processor(MessageQueue.whatsappWebhookQueue)
export class WhatsappWebhookProcessor {
  constructor(private readonly whatsappWebhook: WhatsappWebhook) {}

  @Process(WHATSAPP_WEBHOOK_PROCESSOR_NAME)
  async handle({ payload }: WhatsappWebhookJobData): Promise<void> {
    await this.whatsappWebhook.processWebhook(payload);
  }
}
