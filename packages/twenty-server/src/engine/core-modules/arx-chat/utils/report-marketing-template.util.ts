import { type WhatsappSendFailure } from 'src/engine/core-modules/arx-chat/utils/whatsapp-send-failure.util';
import { getCandidateLane } from 'src/engine/core-modules/recruiter-agent/utils/candidate-lane-registry.util';

export type WhatsappMessageStatus = {
  // What Meta charged the message as: marketing, utility, service...
  pricing?: { category?: string };
  // The template name, which our template senders put here and Meta echoes back
  biz_opaque_callback_data?: string;
};

// Meta can re-class an approved utility template as marketing at any time, so
// the category is read from the delivery status, not from our own records.
export const reportMarketingTemplate = async ({
  workspaceId,
  candidateId,
  status,
  sendFailure,
}: {
  workspaceId: string;
  candidateId: string | null | undefined;
  status: WhatsappMessageStatus | undefined;
  sendFailure: WhatsappSendFailure | null;
}): Promise<void> => {
  const isMarketing =
    status?.pricing?.category?.startsWith('marketing') ||
    sendFailure?.reason === 'marketing_limited';

  if (!isMarketing || !candidateId) {
    return;
  }

  try {
    await getCandidateLane()?.reportMarketingTemplate({
      workspaceId,
      candidateId,
      templateName: status?.biz_opaque_callback_data || null,
      isBlocked: sendFailure !== null,
    });
  } catch (error) {
    // The alert must not cost the delivery status update
    console.error(
      `Could not report a marketing template for candidate ${candidateId}:`,
      error,
    );
  }
};
