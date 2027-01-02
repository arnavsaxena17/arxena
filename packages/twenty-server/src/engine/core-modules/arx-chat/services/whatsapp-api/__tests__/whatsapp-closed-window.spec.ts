import { UpdateChat } from 'src/engine/core-modules/arx-chat/services/candidate-engagement/update-chat';
import { MessagingControls } from 'src/engine/core-modules/arx-chat/services/messaging-controls';
import { FacebookWhatsappChatApi } from 'src/engine/core-modules/arx-chat/services/whatsapp-api/facebook-whatsapp/facebook-whatsapp-api';
import { WhatsappClosedWindowService } from 'src/engine/core-modules/arx-chat/services/whatsapp-api/facebook-whatsapp/whatsapp-closed-window.service';
import { registerClosedWindowSender } from 'src/engine/core-modules/arx-chat/utils/whatsapp-closed-window-registry.util';

const send = async ({
  query,
  action = 'retried_with_template',
}: {
  query: jest.Mock;
  action?: string;
}) => {
  const recover = jest.fn().mockResolvedValue({ action, detail: 'detail' });
  const sendFreeForm = jest
    .spyOn(
      FacebookWhatsappChatApi.prototype,
      'sendWhatsappMessageVIAFacebookAPI',
    )
    .mockResolvedValue({ status: 'success' } as never);
  const record = jest
    .spyOn(UpdateChat.prototype, 'updateCandidateEngagementDataInTable')
    .mockResolvedValue(undefined as never);

  new WhatsappClosedWindowService(
    { recover } as never,
    { query } as never,
  ).onModuleInit();

  const result = await new MessagingControls(
    {
      getWorkspaceIdFromToken: jest
        .fn()
        .mockResolvedValue('fe44a968-cba2-429c-b9a1-73869e852a9c'),
      getWorkspaceApiKey: jest.fn().mockResolvedValue('whatsapp-official'),
    } as never,
    {} as never,
  ).sendWhatsappMessage(
    {
      phoneNumberTo: '917000000001',
      messages: [{ content: 'Free text' }],
      messageObj: [
        { role: 'assistant', content: null },
        { role: 'tool', content: 'Reminder set' },
        { role: 'assistant', content: 'Free text' },
      ],
    } as never,
    { id: 'candidate-1', messagingChannel: 'WHATSAPP_OFFICIAL' } as never,
    {} as never,
    [],
    { chatControlType: 'startChat' } as never,
    'token',
  );

  return { result, recover, sendFreeForm, record };
};

describe('sending to a candidate on WhatsApp Official', () => {
  const originalEnvironment = process.env;

  beforeEach(() => {
    process.env = { ...originalEnvironment };
    delete process.env.CHAT_KILL_SWITCH;
    delete process.env.CHAT_SIMULATION;
  });

  afterEach(() => {
    process.env = originalEnvironment;
    registerClosedWindowSender(null);
    jest.restoreAllMocks();
  });

  it('should send only the template when the 24h window is closed', async () => {
    const { result, recover, sendFreeForm, record } = await send({
      query: jest.fn().mockResolvedValue([]),
    });

    expect(result).toEqual({ status: 'success' });
    expect(sendFreeForm).not.toHaveBeenCalled();
    expect(recover).toHaveBeenCalledWith(
      expect.objectContaining({
        candidateId: 'candidate-1',
        failedMessageText: 'Free text',
      }),
    );
    // What the tools did is kept; the text the candidate never saw is not
    expect(record.mock.calls[0][1].messageObj).toEqual([
      { role: 'assistant', content: null },
      { role: 'tool', content: 'Reminder set' },
      { role: 'assistant', content: '#DONTRESPOND#' },
    ]);
  });

  it('should send the message as written when the window is open', async () => {
    const { recover, sendFreeForm } = await send({
      query: jest.fn().mockResolvedValue([{}]),
    });

    expect(sendFreeForm).toHaveBeenCalledTimes(1);
    expect(recover).not.toHaveBeenCalled();
  });

  it('should send the message as written when the window check fails', async () => {
    const { recover, sendFreeForm } = await send({
      query: jest.fn().mockRejectedValue(new Error('no table')),
    });

    expect(sendFreeForm).toHaveBeenCalledTimes(1);
    expect(recover).not.toHaveBeenCalled();
  });

  it('should report a failure when the template does not go out', async () => {
    const { result, sendFreeForm } = await send({
      query: jest.fn().mockResolvedValue([]),
      action: 'notified_recruiter',
    });

    expect(result).toEqual({ status: 'failed', message: 'detail' });
    expect(sendFreeForm).not.toHaveBeenCalled();
  });
});
