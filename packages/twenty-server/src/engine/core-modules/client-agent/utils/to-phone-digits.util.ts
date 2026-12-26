import { getWhatsappRecipient } from 'src/engine/core-modules/arx-chat/utils/whatsapp-recipient.util';

// The number as WhatsApp wants it: digits only, with the country code, which a
// person record keeps apart from the national number
export const toPhoneDigits = (
  phone: string | null,
  callingCode: string | null,
): string | null =>
  getWhatsappRecipient({
    primaryPhoneNumber: phone,
    primaryPhoneCallingCode: callingCode,
  }) || null;
