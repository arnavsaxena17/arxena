import { Injectable, Logger } from '@nestjs/common';

import { getSystemMetaWhatsappEnvCredentials } from 'src/engine/core-modules/arx-chat/utils/meta-whatsapp-account.util';
import { markWhatsappMessageAsRead } from 'src/engine/core-modules/arx-chat/services/whatsapp-api/whatsapp-graph-api.util';
import { InjectMessageQueue } from 'src/engine/core-modules/message-queue/decorators/message-queue.decorator';
import { Process } from 'src/engine/core-modules/message-queue/decorators/process.decorator';
import { Processor } from 'src/engine/core-modules/message-queue/decorators/processor.decorator';
import { MessageQueue } from 'src/engine/core-modules/message-queue/message-queue.constants';
import { MessageQueueService } from 'src/engine/core-modules/message-queue/services/message-queue.service';
import { WorkspaceQueryService } from 'src/engine/core-modules/workspace-modifications/workspace-modifications.service';

// Meta expects the webhook to be acknowledged quickly, so the read receipt is
// best-effort and bounded: a slow or failing Graph call must never delay or
// fail inbound processing.
const MARK_AS_READ_DEADLINE_MS = 2_500;
const MARK_AS_READ_REQUEST_TIMEOUT_MS = 2_000;

// A sent reply marks the message as read sooner. This covers messages that get
// no reply, so they do not stay unread forever.
const UNANSWERED_READ_DELAY_MS = 3 * 60 * 1000;
const MARK_WHATSAPP_MESSAGE_READ_JOB = 'MarkWhatsappMessageReadJob';

type InboundMessageReference = {
  phoneNumberId?: string | null;
  messageId?: string | null;
};

const isNonEmpty = (value?: string | null): value is string =>
  typeof value === 'string' && value.trim().length > 0;

// Meta answers a bad wamid with 131009 and no useful message, so surface the
// Graph error body instead of just the axios status line.
const describeGraphError = (error: unknown): string => {
  const graphMessage = (
    error as { response?: { data?: { error?: { message?: string } } } }
  )?.response?.data?.error?.message;

  if (isNonEmpty(graphMessage)) {
    return graphMessage;
  }

  return error instanceof Error ? error.message : String(error);
};

// Stored ids are sometimes formatted with a leading '+' or spaces; compare on
// digits only so a formatting difference does not silently disable the receipt.
const normalizePhoneNumberId = (value?: string | null): string =>
  (value ?? '').replace(/\D/g, '');

const withDeadline = async <TData>(
  promise: Promise<TData>,
  deadlineMs: number,
): Promise<TData | null> => {
  let timer: NodeJS.Timeout | undefined;

  const deadline = new Promise<null>((resolve) => {
    timer = setTimeout(() => resolve(null), deadlineMs);
  });

  try {
    return await Promise.race([promise, deadline]);
  } finally {
    if (timer) {
      clearTimeout(timer);
    }
  }
};

@Injectable()
@Processor(MessageQueue.delayedJobsQueue)
export class WhatsappReadReceiptService {
  private readonly logger = new Logger(WhatsappReadReceiptService.name);

  constructor(
    private readonly workspaceQueryService: WorkspaceQueryService,
    @InjectMessageQueue(MessageQueue.delayedJobsQueue)
    private readonly delayedQueue: MessageQueueService,
  ) {}

  async scheduleMarkInboundAsRead(
    message: InboundMessageReference,
  ): Promise<void> {
    await this.delayedQueue.add<InboundMessageReference>(
      MARK_WHATSAPP_MESSAGE_READ_JOB,
      message,
      { delay: UNANSWERED_READ_DELAY_MS },
    );
  }

  @Process(MARK_WHATSAPP_MESSAGE_READ_JOB)
  async handle(message: InboundMessageReference): Promise<void> {
    await this.markInboundAsRead(message);
  }

  // Turns the sender's message blue. Meta marks
  // earlier messages in the conversation as read too, so one call per inbound
  // message is enough.
  async markInboundAsRead({
    phoneNumberId,
    messageId,
  }: InboundMessageReference): Promise<boolean> {
    // Lab, Unipile and placeholder ids are unknown to Meta
    if (!isNonEmpty(phoneNumberId) || !messageId?.startsWith('wamid.')) {
      return false;
    }

    // The inner promise must never reject: when the deadline wins the race, a
    // late rejection would surface as an unhandled rejection.
    const receipt = this.sendReadReceipt({ phoneNumberId, messageId }).catch(
      (error) => {
        this.logger.warn(
          `Failed to mark WhatsApp message ${messageId} as read: ${describeGraphError(
            error,
          )}`,
        );

        return false;
      },
    );

    const marked = await withDeadline(receipt, MARK_AS_READ_DEADLINE_MS);

    if (marked === null) {
      this.logger.warn(
        `Timed out marking WhatsApp message ${messageId} as read`,
      );

      return false;
    }

    return marked;
  }

  private async sendReadReceipt({
    phoneNumberId,
    messageId,
  }: {
    phoneNumberId: string;
    messageId: string;
  }): Promise<boolean> {
    const credentials = await this.resolveCredentials(phoneNumberId);

    if (!credentials) {
      this.logger.warn(
        `No Meta WhatsApp credentials for phone number id ${phoneNumberId}; skipping read receipt`,
      );

      return false;
    }

    await markWhatsappMessageAsRead({
      credentials,
      messageId,
      timeoutMs: MARK_AS_READ_REQUEST_TIMEOUT_MS,
    });

    return true;
  }

  private async resolveCredentials(
    phoneNumberId: string,
  ): Promise<{ phoneNumberId: string; apiToken: string } | null> {
    const systemCredentials = getSystemMetaWhatsappEnvCredentials();

    // The agent number is the instance Meta account, so it never needs a
    // workspace lookup.
    if (
      normalizePhoneNumberId(systemCredentials.phoneNumberId) ===
        normalizePhoneNumberId(phoneNumberId) &&
      isNonEmpty(systemCredentials.apiToken)
    ) {
      return {
        phoneNumberId,
        apiToken: systemCredentials.apiToken,
      };
    }

    const workspaceIds =
      await this.workspaceQueryService.findWorkspaceIdsByWhatsappIdentifiers({
        phoneNumberId,
      });

    for (const workspaceId of workspaceIds) {
      const workspaceCredentials =
        await this.workspaceQueryService.getMetaWhatsappCredentials(
          workspaceId,
        );

      // Only the workspace that owns this exact number may send the receipt;
      // a partial identifier match would mark the message read from the wrong
      // number.
      if (
        normalizePhoneNumberId(workspaceCredentials.phoneNumberId) ===
          normalizePhoneNumberId(phoneNumberId) &&
        isNonEmpty(workspaceCredentials.apiToken)
      ) {
        return {
          phoneNumberId,
          apiToken: workspaceCredentials.apiToken,
        };
      }
    }

    return null;
  }
}
