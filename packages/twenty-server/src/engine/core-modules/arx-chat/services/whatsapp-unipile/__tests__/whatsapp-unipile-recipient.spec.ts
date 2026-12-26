import { WhatsappUnipileMessagingService } from 'src/engine/core-modules/arx-chat/services/whatsapp-unipile/whatsapp-unipile-messaging.service';
import { UNKNOWN_COUNTRY_REASON } from 'src/engine/core-modules/arx-chat/utils/missing-recipient.util';

const buildService = () => {
  const service = new WhatsappUnipileMessagingService(
    null as never,
    null as never,
  );
  const sendMessage = jest
    .spyOn(service, 'sendMessage')
    .mockResolvedValue({} as never);

  jest
    .spyOn(service as never, 'resolveWhatsappUnipileAccountId')
    .mockResolvedValue('account-1' as never);

  return { service, sendMessage };
};

const sendTo = (
  service: WhatsappUnipileMessagingService,
  phones: Record<string, string>,
) =>
  service.sendWhatsappMessageVIAUnipileAPI(
    { messages: [{ content: 'Hello' }] } as never,
    { id: 'candidate-1', people: { phones } } as never,
    { id: 'project-1' } as never,
    [],
    { chatControlType: 'startChat' } as never,
    'token',
  );

describe('WhatsappUnipileMessagingService recipient', () => {
  beforeEach(() => jest.restoreAllMocks());

  it.each([
    ['9820976134', '+91', '919820976134@s.whatsapp.net'],
    ['4155552671', '+1', '14155552671@s.whatsapp.net'],
    ['501234567', '+971', '971501234567@s.whatsapp.net'],
  ])('should send %s (%s) to %s', async (number, callingCode, attendeeId) => {
    const { service, sendMessage } = buildService();

    await sendTo(service, {
      primaryPhoneNumber: number,
      primaryPhoneCallingCode: callingCode,
    });

    expect(sendMessage.mock.calls[0][1]).toEqual([attendeeId]);
  });

  it('should refuse to send when the country is unknown', async () => {
    const { service, sendMessage } = buildService();

    const result = await sendTo(service, { primaryPhoneNumber: '9820976134' });

    expect(result).toEqual({
      status: 'failed',
      message: UNKNOWN_COUNTRY_REASON,
    });
    expect(sendMessage).not.toHaveBeenCalled();
  });
});
