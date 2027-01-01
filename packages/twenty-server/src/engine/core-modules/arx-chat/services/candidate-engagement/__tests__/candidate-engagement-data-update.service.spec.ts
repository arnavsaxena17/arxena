import { type CandidateNode } from 'twenty-shared';

import { CandidateEngagementDataUpdateService } from 'src/engine/core-modules/arx-chat/services/candidate-engagement/candidate-engagement-data-update.service';

describe('updateCandidateEngagementStatus', () => {
  const executeGraphQL = jest.fn().mockResolvedValue({ data: {} });
  const executeWorkspaceRawQuery = jest.fn();
  const service = new CandidateEngagementDataUpdateService(
    {
      getWorkspaceIdFromToken: jest.fn().mockResolvedValue('workspace-1'),
      getDataSourceSchema: () => 'workspace_1',
      executeWorkspaceRawQuery,
    } as never,
    { executeGraphQL } as never,
  );

  const sendReply = () =>
    service.updateCandidateEngagementStatus(
      // As loaded when the turn began
      {
        id: 'candidate-1',
        candidateFlags: { stopChat: false },
      } as unknown as CandidateNode,
      {
        messageType: 'botMessage',
        lastEngagementChatControl: 'startChat',
      } as never,
      'token-1',
      { skipOutreachMaterialize: true },
    );

  beforeEach(() => executeGraphQL.mockClear());

  it('should keep a stop and a reminder saved during the turn', async () => {
    const wakeUps = [
      {
        kind: 'chat_follow_up',
        at: '2027-01-02T04:30:00Z',
        scheduledAt: '2027-01-01T04:30:00Z',
      },
    ];

    executeWorkspaceRawQuery.mockResolvedValue([
      { candidateFlags: { stopChat: true, wakeUps } },
    ]);

    await sendReply();

    expect(executeGraphQL.mock.calls[0][1].input.candidateFlags).toEqual(
      expect.objectContaining({
        stopChat: true,
        wakeUps,
        engagementStatus: false,
      }),
    );
  });

  it('should write nothing when the current flags cannot be read', async () => {
    executeWorkspaceRawQuery.mockResolvedValue([]);

    await sendReply();

    expect(executeGraphQL).not.toHaveBeenCalled();
  });
});
