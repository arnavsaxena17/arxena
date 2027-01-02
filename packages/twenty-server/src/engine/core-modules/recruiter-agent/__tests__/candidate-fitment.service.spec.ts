import { type ScreeningPlan } from 'twenty-shared/arx';

import { CandidateFitmentService } from 'src/engine/core-modules/recruiter-agent/services/candidate-fitment.service';

// getWorkspaceSchemaName derives the schema from the id, so it must be a uuid
const WORKSPACE_ID = '20202020-1c25-4d02-bf25-6aeccf7ea419';
const RECORDED_AT = '2026-01-02T00:00:00.000Z';
const TARGET = {
  workspaceId: WORKSPACE_ID,
  projectId: 'p1',
  candidateId: 'c1',
};

const plan: ScreeningPlan = {
  v: 1,
  successDefinition: 'Runs a plant',
  questions: [
    {
      id: 'notice',
      text: 'What is your notice period?',
      tests: '',
      disqualifyingAnswer: 'more than 90 days',
    },
    {
      id: 'plant',
      text: 'Which plant did you run?',
      tests: 'plant leadership',
      disqualifyingAnswer: null,
    },
  ],
  disqualifiers: ['will not relocate'],
  generatedAt: '2026-01-01T00:00:00.000Z',
  generatedBy: 'agent',
};

const noticeAnswer = {
  questionId: 'notice',
  answer: '30 days',
  recordedAt: RECORDED_AT,
};

const verdict = {
  outcome: 'pass',
  score: 0.88,
  failedMustHaves: [],
  unknownKeys: [],
  reason: 'Ran a full plant',
};

const build = ({
  candidate = {} as Record<string, unknown>,
  criteria = null as null | unknown[],
  judgeStage = jest
    .fn()
    .mockResolvedValue({ results: new Map([['c1', verdict]]) }),
} = {}) => {
  const writeOtherFields = jest.fn().mockResolvedValue(undefined);
  const service = new CandidateFitmentService(
    {
      read: jest
        .fn()
        .mockResolvedValue(criteria && { criteria, threshold: 0.5 }),
    } as never,
    { getPlan: jest.fn().mockResolvedValue(plan) } as never,
    { writeOtherFields } as never,
    { getToken: jest.fn().mockResolvedValue('token') } as never,
    { read: jest.fn().mockResolvedValue(null) } as never,
    {
      query: jest.fn().mockResolvedValue([
        {
          id: 'c1',
          name: 'Asha Rao',
          projectId: 'p1',
          candidateFlags: {},
          otherFields: {},
          ...candidate,
        },
      ]),
    } as never,
    { judgeStage } as never,
    undefined,
  );

  return { service, writeOtherFields, judgeStage };
};

const written = (writeOtherFields: jest.Mock) =>
  writeOtherFields.mock.calls[0][0].valuesByRowId.get('c1');

describe('CandidateFitmentService.rescoreCandidate', () => {
  it('should judge the profile and the answers together, once', async () => {
    const { service, writeOtherFields, judgeStage } = build({
      candidate: {
        candidateFlags: { screeningAnswers: [noticeAnswer] },
        otherFields: { profile: { headline: 'Plant head' } },
      },
      criteria: [
        { key: 'cement', description: 'Cement', mustHave: true, weight: 1 },
      ],
    });

    const result = await service.rescoreCandidate(TARGET);
    const [[row], spec] = judgeStage.mock.calls[0];

    expect(judgeStage).toHaveBeenCalledTimes(1);
    expect(row).toMatchObject({
      profile: { headline: 'Plant head' },
      screeningAnswers: [
        { question: 'What is your notice period?', answer: '30 days' },
      ],
    });
    // The open question is not held against the candidate
    expect(spec.criteria.map(({ key }: { key: string }) => key)).toEqual([
      'cement',
      'answer_notice',
      'ruled_out_0',
    ]);
    expect(result).toMatchObject({ scored: true, stage: 'conversation' });
    expect(written(writeOtherFields)).toMatchObject({
      fitmentOutcome: 'pass',
      fitmentReason: 'Ran a full plant',
      fitmentStage: 'conversation',
    });
  });

  it('should skip a candidate with nothing to judge rather than fail them', async () => {
    const { service, writeOtherFields, judgeStage } = build();

    await expect(service.rescoreCandidate(TARGET)).resolves.toMatchObject({
      scored: false,
      reason: 'no_evidence',
    });
    expect(judgeStage).not.toHaveBeenCalled();
    expect(writeOtherFields).not.toHaveBeenCalled();
  });

  it('should put a fail in the fail band however many rules were met', async () => {
    const { service, writeOtherFields, judgeStage } = build({
      candidate: {
        candidateFlags: { screeningAnswers: [noticeAnswer] },
        otherFields: { inferred_years_experience: 32 },
      },
      judgeStage: jest.fn().mockResolvedValue({
        results: new Map([
          [
            'c1',
            {
              ...verdict,
              outcome: 'fail',
              score: 10 / 11,
              reason: 'Fails the title (91%)',
            },
          ],
        ]),
      }),
    });

    await service.rescoreCandidate(TARGET);

    expect(judgeStage.mock.calls[0][0][0].listing).toContain('32');
    expect(written(writeOtherFields).fitmentScore).toBeLessThan(40);
    expect(written(writeOtherFields).fitmentReason).toBe('Fails the title');
  });

  it('should score nothing when the CV is required and cannot be read', async () => {
    const { service, judgeStage } = build({
      candidate: { otherFields: { profile: { headline: 'Plant head' } } },
    });

    await expect(
      service.rescoreCandidate({ ...TARGET, requireCv: true }),
    ).resolves.toMatchObject({ scored: false, reason: 'cv_not_readable' });
    expect(judgeStage).not.toHaveBeenCalled();
  });

  it('should keep the previous score when the judge throws', async () => {
    const { service, writeOtherFields } = build({
      candidate: { candidateFlags: { screeningAnswers: [noticeAnswer] } },
      judgeStage: jest.fn().mockRejectedValue(new Error('model down')),
    });

    const result = await service.rescoreCandidate(TARGET);

    expect(result.scored).toBe(false);
    expect(writeOtherFields).not.toHaveBeenCalled();
  });

  it('should record the outcome it moved from', async () => {
    const { service, writeOtherFields } = build({
      candidate: {
        otherFields: { fitmentOutcome: 'unknown', fitmentScore: 50 },
        candidateFlags: { screeningAnswers: [noticeAnswer] },
      },
    });

    const result = await service.rescoreCandidate(TARGET);

    expect(result.previous?.outcome).toBe('unknown');
    expect(written(writeOtherFields).fitmentPreviousOutcome).toBe('unknown');
  });
});
