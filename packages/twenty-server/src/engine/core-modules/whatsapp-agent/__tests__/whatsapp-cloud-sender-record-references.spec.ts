import { postWhatsappMessage } from 'src/engine/core-modules/arx-chat/services/whatsapp-api/whatsapp-graph-api.util';
import { WhatsappCloudSenderService } from 'src/engine/core-modules/whatsapp-agent/whatsapp-cloud-sender.service';

jest.mock(
  'src/engine/core-modules/arx-chat/services/whatsapp-api/whatsapp-graph-api.util',
  () => ({
    DEFAULT_WHATSAPP_GRAPH_VERSION: 'v20.0',
    postWhatsappMessage: jest.fn(),
  }),
);

const postWhatsappMessageMock = postWhatsappMessage as jest.MockedFunction<
  typeof postWhatsappMessage
>;

describe('WhatsappCloudSenderService record references', () => {
  const originalPhoneNumberId = process.env.FACEBOOK_WHATSAPP_PHONE_NUMBER_ID;
  const originalApiToken = process.env.FACEBOOK_WHATSAPP_API_TOKEN;

  beforeEach(() => {
    process.env.FACEBOOK_WHATSAPP_PHONE_NUMBER_ID = '407894769081859';
    process.env.FACEBOOK_WHATSAPP_API_TOKEN = 'fb-token';
    delete process.env.CHAT_KILL_SWITCH;
    postWhatsappMessageMock.mockReset();
    postWhatsappMessageMock.mockResolvedValue({
      data: { messages: [{ id: 'wamid.ABC' }] },
    } as never);
  });

  afterAll(() => {
    if (originalPhoneNumberId === undefined) {
      delete process.env.FACEBOOK_WHATSAPP_PHONE_NUMBER_ID;
    } else {
      process.env.FACEBOOK_WHATSAPP_PHONE_NUMBER_ID = originalPhoneNumberId;
    }

    if (originalApiToken === undefined) {
      delete process.env.FACEBOOK_WHATSAPP_API_TOKEN;
    } else {
      process.env.FACEBOOK_WHATSAPP_API_TOKEN = originalApiToken;
    }
  });

  it('should never send record-reference markup to the phone', async () => {
    const service = new WhatsappCloudSenderService();

    await service.sendText(
      '919999999999',
      'Saved to the CRM.\n\n[[record:person:fb740db8-4c3a-42a3-92f0-6bcc8ac20952:Dr. Radhika Banka[[/record]]',
    );

    const sentBody = postWhatsappMessageMock.mock.calls[0][0].payload.text.body;

    expect(sentBody).toBe('Saved to the CRM.');
    expect(sentBody).not.toContain('[[record');
  });
});
