import { CandidateStatusSweepService } from 'src/engine/core-modules/recruiter-agent/services/candidate-status-sweep.service';

const WORKSPACE_ID = '20202020-1c25-4d02-bf25-6aeccf7ea419';
const repliedAt = new Date('2027-01-02T06:03:41.000Z');

const build = () => {
  const store = new Map<string, unknown>();
  const add = jest.fn();
  const setConversationStatus = jest.fn();
  const markLaneTurnFailed = jest.fn();
  const getInFlightJobs = jest
    .fn()
    .mockResolvedValue([{ data: { laneTurnId: 'waiting' } }, { data: {} }]);
  const query = jest.fn(
    async (sql: string): Promise<unknown[]> =>
      sql.includes('laneTurns') ? [] : [{ candidateId: 'c1', repliedAt }],
  );
  const cache = {
    setIfAbsent: jest.fn().mockResolvedValue(true),
    get: jest.fn(async (key: string) => store.get(key)),
    set: jest.fn(async (key: string, value: unknown) => store.set(key, value)),
  };
  const service = new CandidateStatusSweepService(
    { add, getInFlightJobs } as never,
    { setConversationStatus, markLaneTurnFailed } as never,
    { find: jest.fn().mockResolvedValue([{ id: WORKSPACE_ID }]) } as never,
    { query } as never,
    cache as never,
  );

  return {
    service,
    add,
    setConversationStatus,
    markLaneTurnFailed,
    query,
    cache,
  };
};

describe('CandidateStatusSweepService', () => {
  const previous = process.env.CHAT_KILL_SWITCH;

  beforeEach(() => {
    delete process.env.CHAT_KILL_SWITCH;
  });

  afterAll(() => {
    if (previous === undefined) {
      delete process.env.CHAT_KILL_SWITCH;
    } else {
      process.env.CHAT_KILL_SWITCH = previous;
    }
  });

  it('should ask the chat twice, then hand the candidate to the recruiter', async () => {
    const { service, add, setConversationStatus } = build();

    await service.sweep();
    await service.sweep();

    expect(add).toHaveBeenCalledTimes(2);
    expect(add).toHaveBeenCalledWith(
      'EngagedCandidateProcessor',
      expect.objectContaining({
        candidateId: 'c1',
        statusOwedSince: repliedAt.toISOString(),
      }),
    );
    expect(setConversationStatus).not.toHaveBeenCalled();

    await service.sweep();

    expect(add).toHaveBeenCalledTimes(2);
    expect(setConversationStatus).toHaveBeenCalledWith(
      expect.objectContaining({
        candidateIds: ['c1'],
        status: 'NEEDS_RECRUITER',
        source: 'system',
      }),
    );
  });

  it('should report a lost message, leaving out those still in the queue', async () => {
    const { service, markLaneTurnFailed, query } = build();

    query.mockImplementation(async (sql) =>
      sql.includes('laneTurns') ? [{ candidateId: 'c2', turnId: 'lost' }] : [],
    );
    await service.sweep();

    expect(query).toHaveBeenCalledWith(expect.stringContaining('laneTurns'), [
      ['waiting'],
      7,
      1800,
    ]);
    expect(markLaneTurnFailed).toHaveBeenCalledTimes(1);
    expect(markLaneTurnFailed).toHaveBeenCalledWith(
      expect.objectContaining({
        workspaceId: WORKSPACE_ID,
        candidateId: 'c2',
        turnId: 'lost',
      }),
    );
  });

  it('should do nothing when another process has this run or chats are killed', async () => {
    const { service, add, cache } = build();

    cache.setIfAbsent.mockResolvedValueOnce(false);
    await service.sweep();
    process.env.CHAT_KILL_SWITCH = 'outbound';
    await service.sweep();

    expect(add).not.toHaveBeenCalled();
  });
});
