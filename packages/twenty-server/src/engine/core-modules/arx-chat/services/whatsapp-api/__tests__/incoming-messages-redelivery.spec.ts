import { FilterCandidates } from 'src/engine/core-modules/arx-chat/services/candidate-engagement/filter-candidates';
import { IncomingWhatsappMessages } from 'src/engine/core-modules/arx-chat/services/whatsapp-api/incoming-messages';

const SIX_DAYS_IN_SECONDS = 6 * 24 * 60 * 60;

const buildBody = (message: object) =>
  ({
    entry: [
      {
        changes: [
          {
            field: 'messages',
            value: {
              metadata: { display_phone_number: '919800000000' },
              messages: [
                {
                  from: '919800000101',
                  id: 'wamid.LATE.1',
                  timestamp: `${Math.floor(Date.now() / 1000) - SIX_DAYS_IN_SECONDS}`,
                  ...message,
                },
              ],
            },
          },
        ],
      },
    ],
  }) as never;

const setup = (existingRows: object[]) => {
  const incoming = new IncomingWhatsappMessages(
    {
      getDataSourceSchema: () => 'workspace_test',
      executeWorkspaceRawQuery: jest.fn().mockResolvedValue(existingRows),
    } as never,
    {} as never,
  );

  jest
    .spyOn(incoming, 'getApiKeyToUseFromPhoneNumberMessageReceived')
    .mockResolvedValue({ token: 'token', workspaceId: 'workspace' } as never);

  const getCandidate = jest
    .spyOn(FilterCandidates.prototype, 'getCandidateInformation')
    .mockResolvedValue({ name: 'Test', project: {} } as never);
  const save = jest
    .spyOn(incoming, 'createAndUpdateIncomingCandidateChatMessage')
    .mockResolvedValue(undefined as never);

  return { incoming, getCandidate, save };
};

describe('IncomingWhatsappMessages redelivery', () => {
  beforeEach(() => {
    jest.spyOn(console, 'log').mockImplementation(() => undefined);
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('should save a message that Meta delivers days late', async () => {
    const { incoming, save } = setup([]);

    await incoming.receiveIncomingMessagesFromFacebook(
      buildBody({ type: 'text', text: { body: 'Yes, interested' } }),
    );

    expect(save).toHaveBeenCalledTimes(1);
  });

  it.each([
    { type: 'text', text: { body: 'Yes, interested' } },
    { type: 'audio', audio: { id: 'media-1' } },
    { type: 'document', document: { id: 'media-2', filename: 'cv.pdf' } },
  ])('should skip a $type message that is already saved', async (message) => {
    const { incoming, getCandidate, save } = setup([{ id: 'saved' }]);

    await incoming.receiveIncomingMessagesFromFacebook(buildBody(message));

    expect(getCandidate).not.toHaveBeenCalled();
    expect(save).not.toHaveBeenCalled();
  });
});
