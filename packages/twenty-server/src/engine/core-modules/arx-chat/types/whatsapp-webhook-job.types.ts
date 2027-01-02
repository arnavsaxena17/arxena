import { type WhatsAppBusinessAccount } from 'twenty-shared';

import type { MessageQueueJobData } from 'src/engine/core-modules/message-queue/interfaces/message-queue-job.interface';

export type WhatsappWebhookJobData = MessageQueueJobData & {
  payload: WhatsAppBusinessAccount;
};

export const WHATSAPP_WEBHOOK_PROCESSOR_NAME = 'WhatsappWebhookProcessor';
