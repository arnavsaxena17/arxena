import { WhatsappAgentService } from 'src/engine/core-modules/whatsapp-agent/whatsapp-agent.service';

describe('WhatsappAgentService.resumeAfterAutomationEvent', () => {
  const workspaceId = 'workspace-id';
  const threadId = 'thread-id';
  const userWorkspaceId = 'user-workspace-id';

  const buildService = (query: jest.Mock) => {
    const service = new WhatsappAgentService(
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      { query } as never,
      {} as never,
    ) as never as {
      resumeAfterAutomationEvent: (event: {
        workspaceId: string;
        workspaceMemberId: string | null;
        threadId: string | null;
        eventId: string;
        service?: string;
        credentialId?: string;
        reason: 'credential_saved' | 'naukri_mfa_approved';
      }) => Promise<{ delivered: boolean }>;
      runAgentTurn: jest.Mock;
    };

    service.runAgentTurn = jest.fn().mockResolvedValue({ delivered: true });

    return service;
  };

  it('re-enters the thread with a Naukri MFA note', async () => {
    const query = jest.fn().mockResolvedValue([{ userWorkspaceId }]);
    const service = buildService(query);

    const result = await service.resumeAfterAutomationEvent({
      workspaceId,
      workspaceMemberId: null,
      threadId,
      eventId: 'event-1',
      reason: 'naukri_mfa_approved',
    });

    expect(result).toEqual({ delivered: true });
    expect(service.runAgentTurn).toHaveBeenCalledWith(
      expect.objectContaining({
        workspaceId,
        userWorkspaceId,
        threadId,
        text: expect.stringContaining('Naukri MFA was approved'),
      }),
    );
  });

  it('skips when the thread is missing', async () => {
    const query = jest.fn().mockResolvedValue([]);
    const service = buildService(query);

    const result = await service.resumeAfterAutomationEvent({
      workspaceId,
      workspaceMemberId: null,
      threadId,
      eventId: 'event-2',
      reason: 'credential_saved',
    });

    expect(result).toEqual({ delivered: false });
    expect(service.runAgentTurn).not.toHaveBeenCalled();
  });
});
