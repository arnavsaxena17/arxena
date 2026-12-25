import { type ScreeningPlan } from 'twenty-shared/arx';

import { CandidateFitmentService } from 'src/engine/core-modules/recruiter-agent/services/candidate-fitment.service';

// getWorkspaceSchemaName derives the schema from the id, so it must be a uuid
const WORKSPACE_ID = '20202020-1c25-4d02-bf25-6aeccf7ea419';
const RECORDED_AT = '2026-01-02T00:00:00.000Z';

const plan: ScreeningPlan = {
  v: 1,
  mode: 'per_project',
  successDefinition: 'Runs a plant',
  capabilities: [],
  failureModes: [],
  assumptions: [],
  questions: [
    {
      id: 'notice',
      kind: 'knockout',
      text: 'What is your notice period?',
      tests: 'notice period',
      strongAnswer: 'under 60 days',
      redFlags: [],
      weight: 3,
      disqualifyingAnswer: 'more than 90 days',
    },
    {
      id: 'plant',
      kind: 'capability',
      text: 'Which plant did you run?',
      tests: 'plant leadership',
      strongAnswer: 'a full plant',
      redFlags: [],
      weight: 2,
    },
  ],
  rubric: {
    scale: '0-2',
    passScore: 6,
    disqualifiers: [],
  },
  generatedAt: '2026-01-01T00:00:00.000Z',
  generatedBy: 'agent',
};

const candidateRow = (overrides: Record<string, unknown> = {}) => ({
  id: 'c1',
  name: 'Asha Rao',
  projectId: 'p1',
  candConversationStatus: 'CANDIDATE_IS_KEEN_TO_CHAT',
  candidateFlags: {},
  otherFields: {},
  ...overrides,
});

const build = ({
  candidate = candidateRow(),
  plan: projectPlan = plan,
  rubric = null as null | { criteria: unknown[]; threshold: number },
  judgeResult = undefined as unknown,
} = {}) => {
  const writeOtherFields = jest.fn().mockResolvedValue(undefined);
  const judgeStage = jest.fn().mockResolvedValue({
    results: new Map([['c1', judgeResult]]),
  });

  const service = new CandidateFitmentService(
    {
      read: jest.fn().mockResolvedValue(rubric),
      save: jest.fn(),
    } as never,
    {
      getPlan: jest.fn().mockResolvedValue(projectPlan),
    } as never,
    { writeOtherFields } as never,
    { getToken: jest.fn().mockResolvedValue('token') } as never,
    {
      query: jest.fn().mockResolvedValue([candidate]),
    } as never,
    { judgeStage } as never,
    undefined,
  );

  return { service, writeOtherFields, judgeStage };
};

const written = (writeOtherFields: jest.Mock) =>
  writeOtherFields.mock.calls[0][0].valuesByRowId.get('c1');

describe('CandidateFitmentService.rescoreCandidate', () => {
  it('should score the conversation from the screening answers with no model call', async () => {
    const { service, writeOtherFields, judgeStage } = build({
      candidate: candidateRow({
        candidateFlags: {
          screeningAnswers: [
            {
              questionId: 'notice',
              score: 2,
              answer: '30 days',
              recordedAt: RECORDED_AT,
            },
            {
              questionId: 'plant',
              score: 2,
              answer: 'Ran the Pune plant',
              recordedAt: RECORDED_AT,
            },
          ],
        },
      }),
    });

    const result = await service.rescoreCandidate({
      workspaceId: WORKSPACE_ID,
      projectId: 'p1',
      candidateId: 'c1',
      stage: 'conversation',
    });

    expect(result.scored).toBe(true);
    expect(result.next?.outcome).toBe('pass');
    expect(judgeStage).not.toHaveBeenCalled();
    expect(written(writeOtherFields)).toMatchObject({
      fitmentOutcome: 'pass',
      fitmentScore: 100,
      fitmentStage: 'conversation',
    });
  });

  it('should fail a candidate disqualified by their own answer', async () => {
    const { service, writeOtherFields } = build({
      candidate: candidateRow({
        candidateFlags: {
          screeningAnswers: [
            {
              questionId: 'notice',
              score: 2,
              answer: 'more than 90 days',
              recordedAt: RECORDED_AT,
            },
            {
              questionId: 'plant',
              score: 2,
              answer: 'Ran the Pune plant',
              recordedAt: RECORDED_AT,
            },
          ],
        },
      }),
    });

    const result = await service.rescoreCandidate({
      workspaceId: WORKSPACE_ID,
      projectId: 'p1',
      candidateId: 'c1',
      stage: 'conversation',
    });

    expect(result.next?.outcome).toBe('fail');
    expect(written(writeOtherFields).fitmentReason).toContain('notice period');
  });

  it('should read an incomplete screening as unknown, not a fail', async () => {
    const { service, writeOtherFields } = build({
      candidate: candidateRow({
        candidateFlags: {
          screeningAnswers: [
            {
              questionId: 'notice',
              score: 2,
              answer: '30 days',
              recordedAt: RECORDED_AT,
            },
          ],
        },
      }),
    });

    const result = await service.rescoreCandidate({
      workspaceId: WORKSPACE_ID,
      projectId: 'p1',
      candidateId: 'c1',
      stage: 'conversation',
    });

    expect(result.next?.outcome).toBe('unknown');
    expect(written(writeOtherFields).fitmentOutcome).toBe('unknown');
  });

  it('should skip a candidate with no answers rather than fail them', async () => {
    const { service, writeOtherFields } = build();

    const result = await service.rescoreCandidate({
      workspaceId: WORKSPACE_ID,
      projectId: 'p1',
      candidateId: 'c1',
      stage: 'conversation',
    });

    expect(result).toMatchObject({ scored: false, reason: 'no_evidence' });
    expect(writeOtherFields).not.toHaveBeenCalled();
  });

  it('should skip the cv stage when the project has no rubric', async () => {
    const { service, writeOtherFields } = build();

    const result = await service.rescoreCandidate({
      workspaceId: WORKSPACE_ID,
      projectId: 'p1',
      candidateId: 'c1',
      stage: 'cv',
    });

    expect(result).toMatchObject({ scored: false, reason: 'no_evidence' });
    expect(writeOtherFields).not.toHaveBeenCalled();
  });

  it('should keep the previous score when the judge throws', async () => {
    const { service, writeOtherFields, judgeStage } = build({
      candidate: candidateRow({
        otherFields: { profile: { headline: 'Plant head' } },
      }),
      rubric: { criteria: [], threshold: 0.5 },
    });

    judgeStage.mockRejectedValue(new Error('model down'));

    const result = await service.rescoreCandidate({
      workspaceId: WORKSPACE_ID,
      projectId: 'p1',
      candidateId: 'c1',
      stage: 'profile',
    });

    expect(result.scored).toBe(false);
    expect(writeOtherFields).not.toHaveBeenCalled();
  });

  it('should record the outcome it moved from', async () => {
    const { service, writeOtherFields } = build({
      candidate: candidateRow({
        otherFields: { fitmentOutcome: 'unknown', fitmentScore: 50 },
        candidateFlags: {
          screeningAnswers: [
            {
              questionId: 'notice',
              score: 2,
              answer: '30 days',
              recordedAt: RECORDED_AT,
            },
            {
              questionId: 'plant',
              score: 2,
              answer: 'Ran the Pune plant',
              recordedAt: RECORDED_AT,
            },
          ],
        },
      }),
    });

    const result = await service.rescoreCandidate({
      workspaceId: WORKSPACE_ID,
      projectId: 'p1',
      candidateId: 'c1',
      stage: 'conversation',
    });

    expect(result.previous?.outcome).toBe('unknown');
    expect(written(writeOtherFields).fitmentPreviousOutcome).toBe('unknown');
  });
});

describe('CandidateFitmentService.failForTerminalStatus', () => {
  it('should fail a candidate who declined, whatever their score', async () => {
    const { service, writeOtherFields } = build({
      candidate: candidateRow({
        otherFields: { fitmentOutcome: 'pass', fitmentScore: 90 },
      }),
    });

    const result = await service.failForTerminalStatus({
      workspaceId: WORKSPACE_ID,
      projectId: 'p1',
      candidateId: 'c1',
      status: 'CONVERSATION_CLOSED',
      rejectionReason: 'Expects 60L against a budget of 40L.',
    });

    expect(result.scored).toBe(true);
    expect(written(writeOtherFields)).toMatchObject({
      fitmentOutcome: 'fail',
      fitmentScore: 0,
      fitmentReason: 'Closed: Expects 60L against a budget of 40L.',
      fitmentPreviousOutcome: 'pass',
    });
  });

  it('should leave a non-terminal status alone', async () => {
    const { service, writeOtherFields } = build();

    const result = await service.failForTerminalStatus({
      workspaceId: WORKSPACE_ID,
      projectId: 'p1',
      candidateId: 'c1',
      status: 'CANDIDATE_IS_KEEN_TO_CHAT',
    });

    expect(result).toMatchObject({ scored: false, reason: 'not_terminal' });
    expect(writeOtherFields).not.toHaveBeenCalled();
  });
});
