import { getMissingRecipientReason } from 'src/engine/core-modules/arx-chat/utils/missing-recipient.util';

describe('getMissingRecipientReason', () => {
  it('should allow a WhatsApp send when the candidate has a phone number', () => {
    expect(
      getMissingRecipientReason('whatsapp-official', '918850185934'),
    ).toBeNull();
    expect(
      getMissingRecipientReason('whatsapp-unipile', '918850185934'),
    ).toBeNull();
  });

  it('should refuse a WhatsApp send when the phone number is empty', () => {
    expect(getMissingRecipientReason('whatsapp-official', '')).toBe(
      'Candidate has no phone number',
    );
    expect(getMissingRecipientReason('whatsapp-unipile', '   ')).toBe(
      'Candidate has no phone number',
    );
  });

  it('should refuse a LinkedIn send when the profile URL is empty', () => {
    expect(getMissingRecipientReason('linkedin', '')).toBe(
      'Candidate has no LinkedIn profile',
    );
    expect(getMissingRecipientReason('linkedin-inmail', '')).toBe(
      'Candidate has no LinkedIn profile',
    );
  });

  it('should refuse an email send when the address is empty', () => {
    expect(getMissingRecipientReason('email', '')).toBe(
      'Candidate has no email address',
    );
  });

  it('should not block an unknown transport', () => {
    expect(getMissingRecipientReason('comment', '')).toBeNull();
  });

  it('should ask for a country code when a number is stored without one', () => {
    expect(
      getMissingRecipientReason('whatsapp-official', '', '9820976134'),
    ).toContain('country code');
  });
});
