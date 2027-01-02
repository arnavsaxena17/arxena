import {
  describeWhatsappSendFailure,
  type WhatsappSendFailure,
} from 'src/engine/core-modules/arx-chat/utils/whatsapp-send-failure.util';
import { getCandidateLane } from 'src/engine/core-modules/recruiter-agent/utils/candidate-lane-registry.util';

// WhatsApp accepts a message first and can reject it later, after the agent was
// told it was sent
export const reportUndeliveredMessage = async ({
  workspaceId,
  candidateId,
  messageId,
  sendFailure,
}: {
  workspaceId: string;
  candidateId: string | null | undefined;
  messageId: string;
  sendFailure: WhatsappSendFailure;
}): Promise<void> => {
  // reportMarketingTemplate already tells the agent about these
  if (!candidateId || sendFailure.reason === 'marketing_limited') {
    return;
  }

  try {
    await getCandidateLane()?.reportUndeliveredMessage({
      workspaceId,
      candidateId,
      messageId,
      reason: describeWhatsappSendFailure(sendFailure),
    });
  } catch (error) {
    // A throw would make the queue run the whole webhook again
    console.error(
      `Could not report an undelivered message for candidate ${candidateId}:`,
      error,
    );
  }
};
