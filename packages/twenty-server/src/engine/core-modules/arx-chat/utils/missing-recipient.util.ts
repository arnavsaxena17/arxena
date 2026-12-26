import {
  MessagingChannel,
  messagingChannelEquals,
} from 'src/engine/core-modules/arx-chat/utils/messaging-channel.util';

export const UNKNOWN_COUNTRY_REASON =
  'The phone number has no valid country code. Add it to the person (for example +91 98765 43210) and send again.';

// A missing recipient used to reach the provider as an empty `to`, which Meta
// rejects with a bare 400. Return a reason the recruiter can act on instead.
export const getMissingRecipientReason = (
  whatsappKey: string,
  recipient?: string | null,
  storedPhone?: string | null,
): string | null => {
  if (recipient?.trim()) {
    return null;
  }

  if (
    whatsappKey === 'whatsapp-official' ||
    whatsappKey === 'whatsapp-unipile'
  ) {
    return storedPhone?.trim()
      ? UNKNOWN_COUNTRY_REASON
      : 'Candidate has no phone number';
  }

  if (
    messagingChannelEquals(whatsappKey, MessagingChannel.LINKEDIN_CONNECT) ||
    whatsappKey === 'linkedin-inmail'
  ) {
    return 'Candidate has no LinkedIn profile';
  }

  if (messagingChannelEquals(whatsappKey, MessagingChannel.EMAIL)) {
    return 'Candidate has no email address';
  }

  return null;
};
