import { OutreachDeferredResumeCronService } from 'src/engine/core-modules/outreach-command/services/outreach-deferred-resume-cron.service';

describe('OutreachDeferredResumeCronService', () => {
  it('should continue with the next workspaces when one fails', async () => {
    const resumeDueCandidates = jest
      .fn()
      .mockResolvedValueOnce({ resumed: 1 })
      .mockRejectedValueOnce(new Error('Object metadata is missing'))
      .mockResolvedValueOnce({ resumed: 1 });
    const service = new OutreachDeferredResumeCronService(
      {
        getWorkspaces: jest
          .fn()
          .mockResolvedValue(['first', 'broken', 'last']),
      } as never,
      { resumeDueCandidates } as never,
    );

    await service.resumeDueDeferredCandidates();

    expect(
      resumeDueCandidates.mock.calls.map(([{ workspaceId }]) => workspaceId),
    ).toEqual(['first', 'broken', 'last']);
  });
});
