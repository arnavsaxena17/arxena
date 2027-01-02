import { validate as uuidValidate } from 'uuid';

import { FilterCandidates } from 'src/engine/core-modules/arx-chat/services/candidate-engagement/filter-candidates';
import { UpdateChat } from 'src/engine/core-modules/arx-chat/services/candidate-engagement/update-chat';
import { registerCandidateLane } from 'src/engine/core-modules/recruiter-agent/utils/candidate-lane-registry.util';
import { WhatsappReengagementService } from 'src/engine/core-modules/arx-chat/services/whatsapp-api/facebook-whatsapp/whatsapp-reengagement.service';

const CHASER = 'candidate_application_update';
const REENGAGEMENT_TEMPLATE = 'application03_any_source_passive_chat_any';

const recover = async ({
  messageNames = ['botMessage', 'candidateMessage'],
  approved = [CHASER],
  chaserStatus = 'sent',
  followUpTemplate = CHASER,
  candidate = {},
  sendResult = {
    status: 'sent',
    messageId: 'wamid.fallback',
    text: 'Hi Rohit, this is the approved wording',
    parameters: ['Rohit', 'Arnav Saxena'],
  },
}: {
  messageNames?: string[];
  approved?: string[];
  chaserStatus?: 'sent' | 'failed';
  followUpTemplate?: string;
  candidate?: Record<string, unknown>;
  sendResult?: Record<string, unknown>;
} = {}) => {
  jest
    .spyOn(FilterCandidates.prototype, 'getCandidateDetailsById')
    .mockResolvedValue({
      id: 'candidate-1',
      name: 'Rohit Rao',
      project: {
        name: 'Operations Lead',
        company: { name: 'Hiring Company' },
      },
      people: {
        phones: {
          primaryPhoneNumber: '7000000001',
          primaryPhoneCallingCode: '+91',
        },
      },
      chatMessages: {
        edges: messageNames.map((name) => ({ node: { name } })),
      },
      ...candidate,
    } as never);

  const record = jest
    .spyOn(UpdateChat.prototype, 'updateCandidateEngagementDataInTable')
    .mockResolvedValue(undefined as never);
  const sender = {
    listApprovedTemplateNames: jest.fn().mockResolvedValue(approved),
    sendWithParameters: jest.fn(
      async ({ parameters }: { parameters: string[] }) =>
        chaserStatus === 'sent'
          ? { status: 'sent', messageId: 'wamid.chaser', parameters }
          : { status: 'failed', error: 'rejected' },
    ),
    sendTemplate: jest.fn().mockResolvedValue(sendResult),
  };
  const selector = {
    select: jest.fn(async ({ purpose }: { purpose: string }) => ({
      templateName:
        purpose === 'replied_follow_up'
          ? followUpTemplate
          : REENGAGEMENT_TEMPLATE,
      rationale: '',
    })),
  };
  const result = await new WhatsappReengagementService(
    {
      getWorkspaceById: jest.fn().mockResolvedValue({
        companyName: ' Recruiting Company ',
        summary: ' a recruitment firm ',
      }),
    } as never,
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
          'Operations Lead',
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

  it('should ask for a referral with its own template once they have replied', async () => {
    const { sender } = await recover({ followUpTemplate: 'ask_references' });

    expect(sender.sendWithParameters).not.toHaveBeenCalled();
    expect(sender.sendTemplate).toHaveBeenCalledWith(
      expect.objectContaining({ templateName: 'ask_references' }),
      'token',
    );
  });

  it('should open with who recommended a referred candidate', async () => {
    const { sender } = await recover({
      messageNames: ['botMessage'],
      candidate: {
        source: 'referral',
        otherFields: { referred_by: 'Asha Rao' },
      },
    });

    expect(sender.sendTemplate).toHaveBeenCalledWith(
      expect.objectContaining({
        templateName: 'reference_introduction_template',
        context: expect.objectContaining({ referrerName: 'Asha Rao' }),
      }),
      'token',
    );
  });

  it.each([
    ['the candidate never replied', { messageNames: ['botMessage'] }],
    ['the template is not approved', { approved: [REENGAGEMENT_TEMPLATE] }],
    ['the chaser was rejected', { chaserStatus: 'failed' as const }],
  ])('should use the older templates when %s', async (_, options) => {
    const { result, sender, record } = await recover(options);

    expect(sender.sendTemplate).toHaveBeenCalledTimes(1);
    expect(result.templateName).toBe(REENGAGEMENT_TEMPLATE);
    expect(sender.sendTemplate).toHaveBeenCalledWith(
      expect.objectContaining({
        templateName: REENGAGEMENT_TEMPLATE,
        context: expect.objectContaining({
          recruiterCompanyName: 'Recruiting Company',
          recruiterCompanyDescription: 'a recruitment firm',
          companyName: 'Hiring Company',
        }),
      }),
      'token',
    );
    expect(uuidValidate(record.mock.calls[0][1].id)).toBe(true);
    expect(record.mock.calls[0][1].externalMessageId).toBe('wamid.fallback');
    expect(record.mock.calls[0][1].messages).toEqual([
      { content: 'Hi Rohit, this is the approved wording' },
    ]);
    expect(record.mock.calls[0][1].messageObj[0].template).toEqual({
      name: REENGAGEMENT_TEMPLATE,
      variables: [
        { name: 'candidateFirstName', value: 'Rohit' },
        { name: 'recruiterName', value: 'Arnav Saxena' },
      ],
    });
  });

  it('should hold the message and tell the recruiter when a value is missing', async () => {
    const reportIncompleteTemplate = jest.fn();

    registerCandidateLane({ reportIncompleteTemplate } as never);

    const { result, record } = await recover({
      messageNames: ['botMessage'],
      sendResult: { status: 'incomplete', missing: ['company name'] },
    });

    registerCandidateLane(null);

    expect(result.action).toBe('held_incomplete');
    expect(result.detail).toContain('has no value for company name');
    expect(reportIncompleteTemplate).toHaveBeenCalledWith({
      workspaceId: 'workspace-1',
      candidateId: 'candidate-1',
      reason: result.detail,
    });
    expect(record).not.toHaveBeenCalled();
  });
});
