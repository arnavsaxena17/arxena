import { getWhatsappRecipient } from 'src/engine/core-modules/arx-chat/utils/whatsapp-recipient.util';

describe('getWhatsappRecipient', () => {
  it.each([
    ['9820976134', '+91', '919820976134'],
    ['4155552671', '+1', '14155552671'],
    ['501234567', '+971', '971501234567'],
  ])('should send %s with calling code %s to %s', (number, code, expected) => {
    expect(
      getWhatsappRecipient({
        primaryPhoneNumber: number,
        primaryPhoneCallingCode: code,
      }),
    ).toBe(expected);
  });

  it('should return no recipient when the country is unknown', () => {
    expect(getWhatsappRecipient({ primaryPhoneNumber: '9820976134' })).toBe('');
    expect(getWhatsappRecipient(undefined)).toBe('');
  });
});
