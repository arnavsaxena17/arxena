import axios from 'axios';

import { WhatsappTemplateSenderService } from 'src/engine/core-modules/arx-chat/services/whatsapp-api/facebook-whatsapp/whatsapp-template-sender.service';

jest.mock('axios');

const buildService = () =>
  new WhatsappTemplateSenderService({
    getWorkspaceIdFromToken: jest.fn().mockResolvedValue('workspace-1'),
    getMetaWhatsappCredentials: jest
      .fn()
      .mockResolvedValue({ apiToken: 'token', assetId: 'asset-1' }),
  } as never);

const template = (name: string, language: string, text: string) => ({
  name,
  language,
  components: [{ type: 'BODY', text }],
});

describe('WhatsappTemplateSenderService.getTemplateText', () => {
  it('should fill the exact template in the language we send', async () => {
    jest.mocked(axios.get).mockResolvedValue({
      data: {
        data: [
          template('check_interest_in_role', 'en', 'Wrong one {{1}}'),
          template('check_interest', 'hi', 'Namaste {{1}}'),
          template('check_interest', 'en', 'Hi {{1}}, about {{2}}. Bye {{1}}'),
        ],
      },
    });

    await expect(
      buildService().getTemplateText(
        'check_interest',
        ['Asha', '$& role'],
        't',
      ),
    ).resolves.toBe('Hi Asha, about $& role. Bye Asha');
  });

  it('should return null when Meta cannot be read, so the send goes on', async () => {
    jest.mocked(axios.get).mockRejectedValue(new Error('timeout'));

    await expect(
      buildService().getTemplateText('check_interest', ['Asha'], 't'),
    ).resolves.toBeNull();
  });
});

describe('WhatsappTemplateSenderService.sendTemplate', () => {
  it('should send nothing when a value is missing', async () => {
    const service = buildService();
    const send = jest.spyOn(service, 'sendWithParameters');

    await expect(
      service.sendTemplate(
        {
          recipient: '917000000001',
          templateName: 'check_interest_in_role',
          context: { candidateFirstName: 'Asha', companyName: '' } as never,
        },
        't',
      ),
    ).resolves.toEqual({ status: 'incomplete', missing: ['company name'] });
    expect(send).not.toHaveBeenCalled();
  });
});
