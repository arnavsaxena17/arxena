import { phonesFieldToE164, toWhatsappDigits } from 'twenty-shared/utils';

// Digits with the country code, or '' when the stored phone does not say which
// country it belongs to. A guess could message a stranger
export const getWhatsappRecipient = (
  phones: Parameters<typeof phonesFieldToE164>[0],
): string => {
  const e164 = phonesFieldToE164(phones);

  return e164 ? toWhatsappDigits(e164) : '';
};
