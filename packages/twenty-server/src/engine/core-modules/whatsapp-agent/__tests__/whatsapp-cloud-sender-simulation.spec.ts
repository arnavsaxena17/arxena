import { Logger } from '@nestjs/common';

import { postWhatsappMessage } from 'src/engine/core-modules/arx-chat/services/whatsapp-api/whatsapp-graph-api.util';
import { WhatsappCloudSenderService } from 'src/engine/core-modules/whatsapp-agent/whatsapp-cloud-sender.service';

jest.mock(
  'src/engine/core-modules/arx-chat/services/whatsapp-api/whatsapp-graph-api.util',
  () => ({
    DEFAULT_WHATSAPP_GRAPH_VERSION: 'v27.0',
    postWhatsappMessage: jest.fn(),
  }),
);

describe('WhatsappCloudSenderService in simulation', () => {
  const originalEnv = process.env;
  const logSpy = jest.spyOn(Logger.prototype, 'log').mockImplementation();

  beforeEach(() => {
    jest.clearAllMocks();
    process.env = {
      ...originalEnv,
      NODE_ENV: 'test',
      CHAT_KILL_SWITCH: '',
      CHAT_SIMULATION: 'true',
      CHAT_SIMULATION_ALLOWLIST: '917021977981',
      FACEBOOK_WHATSAPP_PHONE_NUMBER_ID: '407894769081859',
      FACEBOOK_WHATSAPP_API_TOKEN: 'fb-token',
    };
    (postWhatsappMessage as jest.Mock).mockResolvedValue({
      data: { messages: [{ id: 'wamid.REAL' }] },
    });
  });

  afterAll(() => {
    process.env = originalEnv;
    logSpy.mockRestore();
  });

  it('should send for real when the recipient is allowlisted', async () => {
    const sent = await new WhatsappCloudSenderService().sendText(
      '917021977981',
      'Hello',
    );

    expect(sent).toEqual([{ text: 'Hello', messageId: 'wamid.REAL' }]);
    expect(postWhatsappMessage).toHaveBeenCalledTimes(1);
  });

  it('should log and not send when the recipient is not allowlisted', async () => {
    const [sent] = await new WhatsappCloudSenderService().sendText(
      '919999999999',
      'Hello',
    );

    expect(sent.messageId).toMatch(/^sim_/);
    expect(postWhatsappMessage).not.toHaveBeenCalled();
    expect(logSpy).toHaveBeenCalledWith(
      '[SIMULATED, not sent] WhatsApp to 919999999999: Hello',
    );
  });
});
