import { validate as uuidValidate } from 'uuid';

import { FilterCandidates } from 'src/engine/core-modules/arx-chat/services/candidate-engagement/filter-candidates';
import { UpdateChat } from 'src/engine/core-modules/arx-chat/services/candidate-engagement/update-chat';
import { WhatsappReengagementService } from 'src/engine/core-modules/arx-chat/services/whatsapp-api/facebook-whatsapp/whatsapp-reengagement.service';

const CHASER = 'candidate_application_update';

const recover = async ({
  messageNames = ['botMessage', 'candidateMessage'],
  approved = [CHASER],
  chaserStatus = 'sent',
}: {
  messageNames?: string[];
  approved?: string[];
  chaserStatus?: 'sent' | 'failed';
} = {}) => {
  jest
    .spyOn(FilterCandidates.prototype, 'getCandidateDetailsById')
    .mockResolvedValue({
      id: 'candidate-1',
      name: 'Rohit Rao',
      people: {
        phones: {
          primaryPhoneNumber: '7000000001',
          primaryPhoneCallingCode: '+91',
        },
      },
      chatMessages: {
        edges: messageNames.map((name) => ({ node: { name } })),
      },
    } as never);

  const record = jest
    .spyOn(UpdateChat.prototype, 'updateCandidateEngagementDataInTable')
    .mockResolvedValue(undefined as never);
  const sender = {
    listApprovedTemplateNames: jest.fn().mockResolvedValue(approved),
    sendWithParameters: jest
      .fn()
      .mockResolvedValue(
        chaserStatus === 'sent'
          ? { status: 'sent', messageId: 'wamid.chaser' }
          : { status: 'failed', error: 'rejected' },
      ),
    sendTemplate: jest
      .fn()
      .mockResolvedValue({ status: 'sent', messageId: 'wamid.fallback' }),
  };
  const selector = {
    select: jest
      .fn()
      .mockResolvedValue({ templateName: 'check_interest', rationale: '' }),
  };
  const result = await new WhatsappReengagementService(
    {} as never,
    {} as never,
    sender as never,
    selector as never,
    { notify: jest.fn() } as never,
  ).recover({
    workspaceId: 'workspace-1',
    candidateId: 'candidate-1',
    failedMessageId: 'message-1',
    failedMessageText: 'Hi Rohit, are you still interested in the role?',
    failure: {
      reason: 'reengagement_window_closed',
      code: 131047,
      detail: '',
    },
    apiToken: 'token',
  });

  return { result, sender, record };
};

describe('WhatsappReengagementService chaser', () => {
  afterEach(() => jest.restoreAllMocks());

  it('should resend the same message inside the chaser template', async () => {
    const { result, sender, record } = await recover();

    expect(result.templateName).toBe(CHASER);
    expect(sender.sendWithParameters).toHaveBeenCalledWith(
      expect.objectContaining({
        recipient: '917000000001',
        parameters: [
          'Rohit',
          'the role we discussed',
          'are you still interested in the role?',
        ],
      }),
      'token',
    );
    expect(sender.sendTemplate).not.toHaveBeenCalled();
    expect(uuidValidate(record.mock.calls[0][1].id)).toBe(true);
    expect(record.mock.calls[0][1].externalMessageId).toBe('wamid.chaser');
    expect(JSON.stringify(record.mock.calls[0][1])).toContain(
      'are you still interested in the role?',
    );
  });

  it.each([
    ['the candidate never replied', { messageNames: ['botMessage'] }],
    ['the template is not approved', { approved: ['check_interest'] }],
    ['the chaser was rejected', { chaserStatus: 'failed' as const }],
  ])('should use the older templates when %s', async (_, options) => {
    const { result, sender, record } = await recover(options);

    expect(sender.sendTemplate).toHaveBeenCalledTimes(1);
    expect(result.templateName).toBe('check_interest');
    expect(uuidValidate(record.mock.calls[0][1].id)).toBe(true);
    expect(record.mock.calls[0][1].externalMessageId).toBe('wamid.fallback');
  });
});
