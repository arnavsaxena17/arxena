import { CandidateLaneService } from 'src/engine/core-modules/recruiter-agent/services/candidate-lane.service';

const WORKSPACE_ID = '20202020-1c25-4d02-bf25-6aeccf7ea419';

const build = ({ candidateFlags = {} as Record<string, unknown> } = {}) => {
  const candidate: Record<string, unknown> = {
    id: 'c1',
    name: 'Asha Rao',
    projectId: 'p1',
    candConversationStatus: 'CANDIDATE_IS_KEEN_TO_CHAT',
    candidateFlags,
  };

  const repository = {
    find: jest.fn().mockResolvedValue([]),
    findOne: jest.fn(async () => candidate),
    update: jest.fn(async (_id: string, patch: Record<string, unknown>) => {
      Object.assign(candidate, patch);
    }),
  };

  const service = new CandidateLaneService(
    {} as never,
    {
      executeInWorkspaceContext: async (callback: () => Promise<unknown>) =>
        callback(),
      getRepository: async () => repository,
    } as never,
    {} as never,
    {} as never,
    {} as never,
    {} as never,
    {} as never,
  );

  return { service, candidate };
};

const turn = (overrides: Record<string, unknown> = {}) => ({
  turnId: 't1',
  stage: 'startChat',
  reason: 'stage_start',
  requestedAt: new Date().toISOString(),
  state: 'queued',
  updatedAt: new Date().toISOString(),
  ...overrides,
});

describe('CandidateLaneService lane turns', () => {
  it('should report a turn as sent once the lane has written the reply', async () => {
    const { service, candidate } = build({
      candidateFlags: { laneTurns: [turn()] },
    });

    await service.markLaneTurnSent({
      workspaceId: WORKSPACE_ID,
      candidateId: 'c1',
      turnId: 't1',
    });

    const flags = candidate.candidateFlags as { laneTurns: unknown[] };

    expect(flags.laneTurns[0]).toMatchObject({ turnId: 't1', state: 'sent' });
  });

  it('should keep the failure reason on a turn that never went out', async () => {
    const { service, candidate } = build({
      candidateFlags: { laneTurns: [turn()] },
    });

    await service.markLaneTurnFailed({
      workspaceId: WORKSPACE_ID,
      candidateId: 'c1',
      turnId: 't1',
      error: 'stopped',
    });

    const flags = candidate.candidateFlags as {
      laneTurns: Array<{ state: string; error?: string }>;
    };

    expect(flags.laneTurns[0]).toMatchObject({
      state: 'failed',
      error: 'stopped',
    });
  });

  it('should report a turn stuck in queued past the processing window as failed', async () => {
    const { service } = build({
      candidateFlags: {
        laneTurns: [
          turn({
            requestedAt: new Date(Date.now() - 60 * 60 * 1000).toISOString(),
          }),
        ],
      },
    });

    const status = await service.getLaneTurnStatus({
      workspaceId: WORKSPACE_ID,
      candidateId: 'c1',
      turnId: 't1',
    });

    expect(status?.state).toBe('failed');
    expect(status?.error).toContain('never picked this turn up');
  });

  it('should leave a recently queued turn alone', async () => {
    const { service } = build({ candidateFlags: { laneTurns: [turn()] } });

    const status = await service.getLaneTurnStatus({
      workspaceId: WORKSPACE_ID,
      candidateId: 'c1',
      turnId: 't1',
    });

    expect(status?.state).toBe('queued');
  });

  it('should keep only the last five turns', async () => {
    const { service, candidate } = build({
      candidateFlags: {
        laneTurns: Array.from({ length: 5 }, (_, index) =>
          turn({ turnId: `old-${index}` }),
        ),
      },
    });

    await service.markLaneTurnSent({
      workspaceId: WORKSPACE_ID,
      candidateId: 'c1',
      turnId: 'old-0',
    });

    const flags = candidate.candidateFlags as { laneTurns: unknown[] };

    expect(flags.laneTurns).toHaveLength(5);
  });
});
