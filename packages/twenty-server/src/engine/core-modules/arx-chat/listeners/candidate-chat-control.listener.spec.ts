import { CandidateChatControlListener } from 'src/engine/core-modules/arx-chat/listeners/candidate-chat-control.listener';

const build = () => {
  const updateChat = { createInterimChatQueue: jest.fn() };
  const listener = new CandidateChatControlListener(
    updateChat as never,
    {
      getDataSourceSchema: () => 'schema',
      getApiKeys: async () => [{ id: 'key' }],
      apiKeyService: { generateApiKeyToken: async () => ({ token: 'token' }) },
    } as never,
  );
  const update = (before: object, after: object) =>
    listener.handleCandidateUpdated({
      workspaceId: 'workspace',
      events: [
        {
          recordId: 'candidate',
          properties: {
            updatedFields: ['candidateFlags'],
            diff: { candidateFlags: { before, after } },
          },
        },
      ],
    } as never);

  return { updateChat, update };
};

describe('CandidateChatControlListener', () => {
  it('should start the chat when someone switches the flag on by hand', async () => {
    const { updateChat, update } = build();

    await update(
      { startChat: false, stageStartedAt: '2026-12-01T00:00:00.000Z' },
      { startChat: true, stageStartedAt: '2026-12-01T00:00:00.000Z' },
    );

    expect(updateChat.createInterimChatQueue).toHaveBeenCalledTimes(1);
  });

  it('should not start it again when a chat job switched the flag on', async () => {
    const { updateChat, update } = build();

    await update(
      { startChat: false },
      { startChat: true, stageStartedAt: '2026-12-26T00:00:00.000Z' },
    );

    expect(updateChat.createInterimChatQueue).not.toHaveBeenCalled();
  });
});
