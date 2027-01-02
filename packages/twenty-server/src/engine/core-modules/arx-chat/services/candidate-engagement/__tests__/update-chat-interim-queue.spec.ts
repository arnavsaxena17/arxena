import { getCandidateWakeUpId } from 'twenty-shared/arx';

import { FilterCandidates } from 'src/engine/core-modules/arx-chat/services/candidate-engagement/filter-candidates';
import { UpdateChat } from 'src/engine/core-modules/arx-chat/services/candidate-engagement/update-chat';

describe('UpdateChat.createInterimChatQueue', () => {
  it('should queue a reminder under an id the queue accepts', async () => {
    jest
      .spyOn(FilterCandidates.prototype, 'getCandidateDetailsById')
      .mockResolvedValue({ id: 'candidate-1' } as never);
    const add = jest.fn();
    const updateChat = new UpdateChat(
      { getWorkspaceIdFromToken: async () => 'workspace-1' } as never,
      {} as never,
    );

    Object.assign(updateChat, { messageQueueService: { add } });

    await updateChat.createInterimChatQueue('Follow up', 'candidate-1', 't', {
      jobKey: getCandidateWakeUpId({
        kind: 'chat_follow_up',
        at: '2027-01-04T04:30:00.000Z',
      }),
    });

    expect(add).toHaveBeenCalledTimes(1);
    // The worker cannot read it from a token that has expired by then
    expect(add.mock.calls[0][1].workspaceId).toBe('workspace-1');
    expect(add.mock.calls[0][2].id).not.toContain(':');
  });
});
