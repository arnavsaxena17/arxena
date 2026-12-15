import axios from 'axios';

import { postWhatsappMessage } from 'src/engine/core-modules/arx-chat/services/whatsapp-api/whatsapp-graph-api.util';
import { WhatsappCloudSenderService } from 'src/engine/core-modules/whatsapp-agent/whatsapp-cloud-sender.service';

jest.mock('axios');
jest.mock(
  'src/engine/core-modules/arx-chat/services/whatsapp-api/whatsapp-graph-api.util',
  () => ({
    DEFAULT_WHATSAPP_GRAPH_VERSION: 'v27.0',
    postWhatsappMessage: jest.fn(),
  }),
);

const axiosMock = axios as jest.Mocked<typeof axios>;
const postWhatsappMessageMock = postWhatsappMessage as jest.MockedFunction<
  typeof postWhatsappMessage
>;

describe('WhatsappCloudSenderService.sendMedia', () => {
  const originalPhoneNumberId = process.env.FACEBOOK_WHATSAPP_PHONE_NUMBER_ID;
  const originalApiToken = process.env.FACEBOOK_WHATSAPP_API_TOKEN;

  beforeEach(() => {
    process.env.FACEBOOK_WHATSAPP_PHONE_NUMBER_ID = '407894769081859';
    process.env.FACEBOOK_WHATSAPP_API_TOKEN = 'fb-token';
    delete process.env.CHAT_KILL_SWITCH;
    jest.clearAllMocks();
    postWhatsappMessageMock.mockResolvedValue({
      data: { messages: [{ id: 'wamid.MEDIA' }] },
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

  it('should upload the file then send it by media id', async () => {
    axiosMock.post.mockResolvedValue({ data: { id: 'media-1' } });

    const result = await new WhatsappCloudSenderService().sendMedia({
      to: '918411937769',
      kind: 'document',
      buffer: Buffer.from('pdf'),
      filename: 'JD.pdf',
      mimeType: 'application/pdf',
      caption: 'Here is the JD',
    });

    expect(result).toEqual({ messageId: 'wamid.MEDIA' });
    expect(axiosMock.post).toHaveBeenCalledWith(
      'https://graph.facebook.com/v27.0/407894769081859/media',
      expect.anything(),
      expect.objectContaining({
        headers: expect.objectContaining({
          Authorization: 'Bearer fb-token',
        }),
      }),
    );
    expect(postWhatsappMessageMock).toHaveBeenCalledWith(
      expect.objectContaining({
        payload: {
          messaging_product: 'whatsapp',
          to: '918411937769',
          type: 'document',
          document: {
            id: 'media-1',
            filename: 'JD.pdf',
            caption: 'Here is the JD',
          },
        },
      }),
    );
  });

  it('should send an image without a filename', async () => {
    axiosMock.post.mockResolvedValue({ data: { id: 'media-2' } });

    await new WhatsappCloudSenderService().sendMedia({
      to: '918411937769',
      kind: 'image',
      buffer: Buffer.from('png'),
      filename: 'chart.png',
      mimeType: 'image/png',
    });

    expect(postWhatsappMessageMock.mock.calls[0][0].payload).toEqual({
      messaging_product: 'whatsapp',
      to: '918411937769',
      type: 'image',
      image: { id: 'media-2' },
    });
  });

  it('should return null when the upload is rejected', async () => {
    axiosMock.post.mockResolvedValue({ data: {} });

    expect(
      await new WhatsappCloudSenderService().sendMedia({
        to: '918411937769',
        kind: 'document',
        buffer: Buffer.from('pdf'),
        filename: 'JD.pdf',
        mimeType: 'application/pdf',
      }),
    ).toBeNull();
    expect(postWhatsappMessageMock).not.toHaveBeenCalled();
  });
});
