const candidateDetails = jest.fn();
const createChatControl = jest.fn();
const processCandidate = jest.fn();
const recordStatus = jest.fn();
const processEngagementOperations = jest.fn();
const lane = {
  markLaneTurnHeld: jest.fn(),
  markLaneTurnSent: jest.fn(),
  markLaneTurnFailed: jest.fn(),
};

jest.mock(
  'src/engine/core-modules/arx-chat/services/candidate-engagement/filter-candidates',
  () => ({
    FilterCandidates: jest.fn(() => ({
      getCandidateDetailsById: candidateDetails,
      fetchCandidateByCandidateId: candidateDetails,
    })),
  }),
);
jest.mock(
  'src/engine/core-modules/arx-chat/services/candidate-engagement/candidate-engagement',
  () => ({
    CandidateEngagementArx: {
      create: () => ({ createChatControl, processCandidate, recordStatus }),
    },
  }),
);
jest.mock(
  'src/engine/core-modules/arx-chat/services/candidate-engagement/engaged-candidate-queue.service',
  () => ({
    EngagedCandidateQueueService: jest.fn(() => ({
      checkMessageDuplicateForCandidate: async () => false,
      processEngagementOperations,
    })),
  }),
);
jest.mock(
  'src/engine/core-modules/arx-chat/services/workspace-member-arx.service',
  () => ({
    WorkspaceMemberArxService: jest.fn(() => ({
      getByProject: async () => ({}),
    })),
  }),
);
jest.mock(
  'src/engine/core-modules/arx-chat/services/workspace-member-unipile.service',
  () => ({ WorkspaceMemberUnipileService: class {} }),
);
jest.mock('src/engine/core-modules/arx-chat/utils/calendar-email', () => ({
  CalendarEmailService: class {},
}));
jest.mock(
  'src/engine/core-modules/workspace-modifications/workspace-modifications.service',
  () => ({ WorkspaceQueryService: class {} }),
);
jest.mock('src/engine/core-modules/graphql/static-graphql.service', () => ({
  StaticGraphQLService: class {},
}));
jest.mock(
  'src/engine/core-modules/recruiter-agent/utils/candidate-lane-registry.util',
  () => ({ getCandidateLane: () => lane }),
);

import { INTERVIEW_REMINDER_1H_PROMPT } from 'src/engine/core-modules/recruiter-agent/utils/candidate-lane.util';
import { EngagedCandidateProcessor } from 'src/engine/core-modules/arx-chat/services/candidate-engagement/engaged-candidate-processor.job';

// 02:00 and 11:00 in India, where candidates are assumed to be by default
const NIGHT = new Date('2026-12-11T20:30:00.000Z');
const DAY = new Date('2026-12-11T05:30:00.000Z');
const FIVE_HOURS_MS = 5 * 60 * 60 * 1000;
const HALF_HOUR_MS = 30 * 60 * 1000;

const buildCandidate = (candidateFlags: Record<string, unknown>) => ({
  id: 'candidate-1',
  candidateFlags,
  people: { phones: { primaryPhoneNumber: '919999999999' } },
  project: { id: 'project-1' },
});

const stageStart = {
  candidateId: 'candidate-1',
  workspaceId: 'TBD',
  timestamp: 0,
  interimChat: 'startChat',
  apiToken: 'recruiter-token',
  isIncomingMessage: true,
  laneTurnId: 'turn-1',
};

describe('EngagedCandidateProcessor at night', () => {
  const add = jest.fn();
  const markInboundAsRead = jest.fn();
  const getWorkspaceIdFromToken = jest.fn();
  let processor: EngagedCandidateProcessor;

  beforeEach(() => {
    jest.clearAllMocks();
    jest.useFakeTimers({ now: NIGHT });
    delete process.env.CHAT_SIMULATION;
    delete process.env.DEFAULT_CANDIDATE_TIME_ZONE;
    candidateDetails.mockResolvedValue(buildCandidate({ startChat: true }));
    processCandidate.mockResolvedValue({ sent: true });
    getWorkspaceIdFromToken.mockResolvedValue('workspace-1');
    processor = new EngagedCandidateProcessor(
      {
        getWorkspaceIdFromToken,
        getDataSourceSchema: () => 'schema',
        getMetaWhatsappCredentials: async () => ({ phoneNumberId: 'phone-1' }),
        getApiKeys: async () => [{ id: 'key-1' }],
        apiKeyService: {
          generateApiKeyToken: async () => ({ token: 'workspace-token' }),
        },
      } as never,
      {} as never,
      {} as never,
      {} as never,
      { add } as never,
      { markInboundAsRead } as never,
    );
  });

  afterEach(() => {
    jest.useRealTimers();
    delete process.env.CHAT_SIMULATION;
  });

  it.each([
    [true, 1],
    [false, 0],
  ])(
    'should mark the candidate message as read only when the reply was sent (%s)',
    async (sent, times) => {
      candidateDetails.mockResolvedValue({
        ...buildCandidate({ startChat: true }),
        startChat: true,
      });
      processCandidate.mockResolvedValue({ sent });

      await processor.handle({
        candidateId: 'candidate-1',
        workspaceId: 'workspace-1',
        timestamp: 0,
        messageId: 'wamid.IN.1',
        isIncomingMessage: true,
      });

      expect(processCandidate).toHaveBeenCalledTimes(1);
      expect(markInboundAsRead).toHaveBeenCalledTimes(times);

      if (sent) {
        expect(markInboundAsRead).toHaveBeenCalledWith({
          phoneNumberId: 'phone-1',
          messageId: 'wamid.IN.1',
        });
      }
    },
  );

  it.each([
    ['ask for the status when the chat saved none', -1, 1],
    ['not ask when the chat saved one', 1, 0],
  ])('should %s', async (_label, offsetMs, times) => {
    candidateDetails.mockResolvedValue(
      buildCandidate({
        startChat: true,
        statusSetAt: new Date(NIGHT.getTime() + offsetMs).toISOString(),
      }),
    );

    await processor.handle({
      candidateId: 'candidate-1',
      workspaceId: 'workspace-1',
      timestamp: 0,
      isIncomingMessage: true,
    });

    expect(processCandidate).toHaveBeenCalledTimes(1);
    expect(recordStatus).toHaveBeenCalledTimes(times);
  });

  it('should not fail the job, which would resend the reply, when the status cannot be saved', async () => {
    recordStatus.mockRejectedValueOnce(new Error('model down'));

    await expect(
      processor.handle({
        candidateId: 'candidate-1',
        workspaceId: 'workspace-1',
        timestamp: 0,
        isIncomingMessage: true,
      }),
    ).resolves.toBeUndefined();
    expect(recordStatus).toHaveBeenCalledTimes(1);
  });

  it('should only save the status, and send nothing, for a sweep job', async () => {
    await processor.handle({
      candidateId: 'candidate-1',
      workspaceId: 'workspace-1',
      timestamp: 0,
      statusOwedSince: NIGHT.toISOString(),
    });

    expect(recordStatus).toHaveBeenCalledTimes(1);
    expect(processCandidate).not.toHaveBeenCalled();
  });

  it('should hold a message we start until 07:00 without writing to the chat', async () => {
    await processor.handle(stageStart);

    expect(processCandidate).not.toHaveBeenCalled();
    expect(processEngagementOperations).not.toHaveBeenCalled();

    const [jobName, data, options] = add.mock.calls[0];

    expect(jobName).toBe('EngagedCandidateProcessor');
    expect(data).toMatchObject({
      interimChat: 'startChat',
      workspaceId: 'workspace-1',
      wasHeldOvernight: true,
    });
    // With an id the queue would drop a second message asked for overnight
    expect(options.id).toBeUndefined();
    expect(options.delay).toBeGreaterThanOrEqual(FIVE_HOURS_MS);
    expect(options.delay).toBeLessThan(FIVE_HOURS_MS + HALF_HOUR_MS);
    expect(lane.markLaneTurnHeld).toHaveBeenCalledWith(
      expect.objectContaining({ turnId: 'turn-1' }),
    );
    expect(lane.markLaneTurnFailed).not.toHaveBeenCalled();
  });

  it('should send the held message in the morning with a fresh token', async () => {
    jest.setSystemTime(DAY);

    await processor.handle({
      ...stageStart,
      workspaceId: 'workspace-1',
      wasHeldOvernight: true,
    });

    expect(add).not.toHaveBeenCalled();
    expect(processCandidate).toHaveBeenCalledTimes(1);
    expect(processCandidate.mock.calls[0][3]).toBe('workspace-token');
    expect(lane.markLaneTurnSent).toHaveBeenCalled();
  });

  it('should send a message whose own token expired while it waited its turn', async () => {
    jest.setSystemTime(DAY);
    getWorkspaceIdFromToken.mockRejectedValue(new Error('Token has expired.'));

    await processor.handle({ ...stageStart, workspaceId: 'workspace-1' });

    expect(processCandidate).toHaveBeenCalledTimes(1);
    expect(processCandidate.mock.calls[0][3]).toBe('workspace-token');
    expect(lane.markLaneTurnSent).toHaveBeenCalled();
  });

  it('should not send a held message when the stage was cancelled overnight', async () => {
    jest.setSystemTime(DAY);
    candidateDetails.mockResolvedValue(buildCandidate({ startChat: false }));

    await processor.handle({
      ...stageStart,
      workspaceId: 'workspace-1',
      wasHeldOvernight: true,
    });

    expect(createChatControl).not.toHaveBeenCalled();
    expect(processCandidate).not.toHaveBeenCalled();
    expect(lane.markLaneTurnFailed).toHaveBeenCalled();
  });

  it('should drop a message the main agent called off before it went out', async () => {
    jest.setSystemTime(DAY);
    candidateDetails.mockResolvedValue(
      buildCandidate({
        startChat: true,
        laneTurns: [
          {
            turnId: 'turn-1',
            stage: 'startChat',
            reason: 'stage_start',
            requestedAt: DAY.toISOString(),
            updatedAt: DAY.toISOString(),
            state: 'failed',
          },
        ],
      }),
    );

    await processor.handle(stageStart);

    expect(processCandidate).not.toHaveBeenCalled();
    expect(lane.markLaneTurnFailed).not.toHaveBeenCalled();
  });

  it('should save an instruction as our own, not as a candidate message', async () => {
    jest.setSystemTime(DAY);

    await processor.handle({
      ...stageStart,
      interimChat: '[Arxena] Ask again',
    });

    expect(processEngagementOperations.mock.calls[0]).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ messageType: 'agentInstruction' }),
      ]),
    );
  });

  it('should drop, not hold, a message for a stopped chat', async () => {
    candidateDetails.mockResolvedValue(
      buildCandidate({ startChat: true, stopChat: true }),
    );

    await processor.handle(stageStart);

    expect(add).not.toHaveBeenCalled();
    expect(processCandidate).not.toHaveBeenCalled();
  });

  it('should reply at night to a candidate who has just written', async () => {
    await processor.handle({
      candidateId: 'candidate-1',
      workspaceId: 'workspace-1',
      timestamp: 0,
      isIncomingMessage: true,
    });

    expect(add).not.toHaveBeenCalled();
    expect(processCandidate).toHaveBeenCalledTimes(1);
  });

  it('should send the one-hour interview reminder at night', async () => {
    await processor.handle({
      ...stageStart,
      interimChat: `${INTERVIEW_REMINDER_1H_PROMPT} Remind them.`,
    });

    expect(add).not.toHaveBeenCalled();
    expect(processCandidate).toHaveBeenCalledTimes(1);
  });

  it.each([
    { hoursAway: 1, held: false },
    { hoursAway: 5, held: true },
  ])(
    'should hold=$held a night follow-up when the interview is $hoursAway hours away',
    async ({ hoursAway, held }) => {
      candidateDetails.mockResolvedValue(
        buildCandidate({
          startChat: true,
          bookedSlot: {
            start: new Date(Date.now() + hoursAway * 3_600_000).toISOString(),
            end: new Date(
              Date.now() + (hoursAway + 1) * 3_600_000,
            ).toISOString(),
            timeZone: 'Asia/Kolkata',
            roundId: 'round-1',
            bookedAt: new Date(Date.now()).toISOString(),
          },
        }),
      );

      await processor.handle({
        ...stageStart,
        interimChat: '[Arxena] This is the follow-up you scheduled',
      });

      expect(add).toHaveBeenCalledTimes(held ? 1 : 0);
    },
  );

  it('should not hold anything in chat simulation', async () => {
    process.env.CHAT_SIMULATION = 'true';

    await processor.handle(stageStart);

    expect(add).not.toHaveBeenCalled();
    expect(processCandidate).toHaveBeenCalledTimes(1);
  });
});
