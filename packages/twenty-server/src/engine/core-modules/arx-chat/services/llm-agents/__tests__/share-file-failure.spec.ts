import axios from 'axios';

import { LinkedinUnipileMessagingService } from 'src/engine/core-modules/arx-chat/services/linkedin-unipile/linkedin-unipile-messaging.service';
import { MessagingControls } from 'src/engine/core-modules/arx-chat/services/messaging-controls';
import { WorkspaceMemberArxService } from 'src/engine/core-modules/arx-chat/services/workspace-member-arx.service';

jest.mock('axios');
jest.mock(
  'src/engine/core-modules/arx-chat/utils/chat-simulation.util',
  () => ({
    ...jest.requireActual(
      'src/engine/core-modules/arx-chat/utils/chat-simulation.util',
    ),
    isLinkedinSendSimulated: () => false,
  }),
);

describe('MessagingControls.sendJDViaWhatsapp', () => {
  it('should fail when LinkedIn did not take the file, so the chat never says it was sent', async () => {
    jest.spyOn(console, 'log').mockImplementation(() => undefined);
    jest.mocked(axios).mockResolvedValue({ data: 'file' } as never);
    jest
      .spyOn(WorkspaceMemberArxService.prototype, 'getByProject')
      .mockResolvedValue({ id: 'member-1' } as never);
    jest
      .spyOn(
        LinkedinUnipileMessagingService.prototype,
        'sendLinkedinAttachmentMessage',
      )
      .mockResolvedValue({ status: 'failed', message: 'Rate limit reached' });

    jest
      .spyOn(
        MessagingControls.prototype as never,
        'getMessagingChannelAndWhatsappKey' as never,
      )
      .mockResolvedValue({
        messagingChannel: 'LINKEDIN_CONNECT',
        whatsapp_key: 'LINKEDIN_CONNECT',
      } as never);

    await expect(
      new MessagingControls({} as never, {} as never).sendJDViaWhatsapp(
        {
          id: 'candidate-1',
          messagingChannel: 'LINKEDIN_CONNECT',
          people: {
            linkedinLink: { primaryLinkUrl: 'https://linkedin.com/in/someone' },
          },
        } as never,
        { id: 'project-1' } as never,
        { name: 'JD.pdf', file: [{ url: 'https://files.test/jd' }] } as never,
        { chatControlType: 'startChat' },
        'token',
      ),
    ).rejects.toThrow('Rate limit reached');
  });
});
