import { markWhatsappMessageAsRead } from 'src/engine/core-modules/arx-chat/services/whatsapp-api/whatsapp-graph-api.util';
import { WhatsappReadReceiptService } from 'src/engine/core-modules/arx-chat/services/whatsapp-api/whatsapp-read-receipt.service';

jest.mock(
  'src/engine/core-modules/arx-chat/services/whatsapp-api/whatsapp-graph-api.util',
  () => ({
    DEFAULT_WHATSAPP_GRAPH_VERSION: 'v27.0',
    markWhatsappMessageAsRead: jest.fn(),
  }),
);

const markAsReadMock = markWhatsappMessageAsRead as jest.MockedFunction<
  typeof markWhatsappMessageAsRead
>;

const PHONE_NUMBER_ID = '407894769081859';
const MESSAGE_ID = 'wamid.TEST.1';

const addJob = jest.fn();

const buildService = ({
  workspaceIds = [] as string[],
  workspaceCredentials = {} as Record<
    string,
    { apiToken: string | null; phoneNumberId: string | null }
  >,
} = {}) => {
  const workspaceQueryService = {
    findWorkspaceIdsByWhatsappIdentifiers: jest
      .fn()
      .mockResolvedValue(workspaceIds),
    getMetaWhatsappCredentials: jest.fn((workspaceId: string) =>
      Promise.resolve({
        ...workspaceCredentials[workspaceId],
        apiToken: workspaceCredentials[workspaceId]?.apiToken ?? null,
        phoneNumberId: workspaceCredentials[workspaceId]?.phoneNumberId ?? null,
        appId: null,
        assetId: null,
        usesSystemAccount: false,
      }),
    ),
  };

  return new WhatsappReadReceiptService(
    workspaceQueryService as never,
    { add: addJob } as never,
  );
};

describe('WhatsappReadReceiptService', () => {
  const originalEnv = { ...process.env };

  beforeEach(() => {
    delete process.env.FACEBOOK_WHATSAPP_API_TOKEN;
    delete process.env.FACEBOOK_WHATSAPP_PHONE_NUMBER_ID;
    markAsReadMock.mockReset();
    markAsReadMock.mockResolvedValue({ data: { success: true } } as never);
  });

  afterEach(() => {
    process.env = { ...originalEnv };
  });

  it('marks the inbound message as read with the instance Meta account', async () => {
    process.env.FACEBOOK_WHATSAPP_PHONE_NUMBER_ID = PHONE_NUMBER_ID;
    process.env.FACEBOOK_WHATSAPP_API_TOKEN = 'system-token';

    const marked = await buildService().markInboundAsRead({
      phoneNumberId: PHONE_NUMBER_ID,
      messageId: MESSAGE_ID,
    });

    expect(marked).toBe(true);
    expect(markAsReadMock).toHaveBeenCalledWith({
      credentials: { phoneNumberId: PHONE_NUMBER_ID, apiToken: 'system-token' },
      messageId: MESSAGE_ID,
      timeoutMs: expect.any(Number),
    });
  });

  it('uses the workspace credentials that own the phone number', async () => {
    const service = buildService({
      workspaceIds: ['workspace-1'],
      workspaceCredentials: {
        'workspace-1': {
          apiToken: 'workspace-token',
          phoneNumberId: PHONE_NUMBER_ID,
        },
      },
    });

    const marked = await service.markInboundAsRead({
      phoneNumberId: PHONE_NUMBER_ID,
      messageId: MESSAGE_ID,
    });

    expect(marked).toBe(true);
    expect(markAsReadMock).toHaveBeenCalledWith({
      credentials: {
        phoneNumberId: PHONE_NUMBER_ID,
        apiToken: 'workspace-token',
      },
      messageId: MESSAGE_ID,
      timeoutMs: expect.any(Number),
    });
  });

  it('skips a workspace whose number only partially matches', async () => {
    const service = buildService({
      workspaceIds: ['workspace-1'],
      workspaceCredentials: {
        'workspace-1': {
          apiToken: 'workspace-token',
          phoneNumberId: '4078947690818590',
        },
      },
    });

    const marked = await service.markInboundAsRead({
      phoneNumberId: PHONE_NUMBER_ID,
      messageId: MESSAGE_ID,
    });

    expect(marked).toBe(false);
    expect(markAsReadMock).not.toHaveBeenCalled();
  });

  it('does not throw when the Graph call fails', async () => {
    process.env.FACEBOOK_WHATSAPP_PHONE_NUMBER_ID = PHONE_NUMBER_ID;
    process.env.FACEBOOK_WHATSAPP_API_TOKEN = 'system-token';
    markAsReadMock.mockRejectedValue(new Error('131009 invalid message id'));

    const marked = await buildService().markInboundAsRead({
      phoneNumberId: PHONE_NUMBER_ID,
      messageId: MESSAGE_ID,
    });

    expect(marked).toBe(false);
  });

  it('waits three minutes before marking an unanswered message', async () => {
    const message = { phoneNumberId: PHONE_NUMBER_ID, messageId: MESSAGE_ID };

    await buildService().scheduleMarkInboundAsRead(message);

    expect(addJob).toHaveBeenCalledWith(expect.any(String), message, {
      delay: 180_000,
    });
    expect(markAsReadMock).not.toHaveBeenCalled();
  });

  it('ignores ids that did not come from Meta', async () => {
    process.env.FACEBOOK_WHATSAPP_PHONE_NUMBER_ID = PHONE_NUMBER_ID;
    process.env.FACEBOOK_WHATSAPP_API_TOKEN = 'system-token';

    await buildService().markInboundAsRead({
      phoneNumberId: PHONE_NUMBER_ID,
      messageId: 'lab_in_1',
    });

    expect(markAsReadMock).not.toHaveBeenCalled();
  });

  it('does nothing without a message id', async () => {
    process.env.FACEBOOK_WHATSAPP_PHONE_NUMBER_ID = PHONE_NUMBER_ID;
    process.env.FACEBOOK_WHATSAPP_API_TOKEN = 'system-token';

    const marked = await buildService().markInboundAsRead({
      phoneNumberId: PHONE_NUMBER_ID,
      messageId: null,
    });

    expect(marked).toBe(false);
    expect(markAsReadMock).not.toHaveBeenCalled();
  });

  it('gives up when the Graph call outlives the deadline', async () => {
    process.env.FACEBOOK_WHATSAPP_PHONE_NUMBER_ID = PHONE_NUMBER_ID;
    process.env.FACEBOOK_WHATSAPP_API_TOKEN = 'system-token';
    markAsReadMock.mockReturnValue(new Promise(() => undefined) as never);

    const pending = buildService().markInboundAsRead({
      phoneNumberId: PHONE_NUMBER_ID,
      messageId: MESSAGE_ID,
    });

    await jest.advanceTimersByTimeAsync(5_000);

    await expect(pending).resolves.toBe(false);
  });
});
