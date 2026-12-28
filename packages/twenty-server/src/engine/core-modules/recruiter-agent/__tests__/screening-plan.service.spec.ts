import { ScreeningPlanService } from 'src/engine/core-modules/recruiter-agent/services/screening-plan.service';

const WORKSPACE_ID = '20202020-1c25-4d02-bf25-6aeccf7ea419';

const build = (project: Record<string, unknown> = {}) =>
  new ScreeningPlanService(
    {} as never,
    { query: jest.fn().mockResolvedValue([project]) } as never,
  );

describe('ScreeningPlanService.buildPlan', () => {
  it('should give every question a stable id from its text', () => {
    const plan = build().buildPlan({
      questions: [{ text: 'How many people reported to you?', tests: 'Scale' }],
    });

    expect(plan.questions[0]).toMatchObject({
      id: 'how_many_people_reported_to_you',
      tests: 'Scale',
      disqualifyingAnswer: null,
    });
    expect(plan.generatedBy).toBe('agent');
  });

  it('should refuse a plan with no questions', () => {
    expect(() => build().buildPlan({ questions: [] })).toThrow(
      'at least one question',
    );
  });
});

describe('ScreeningPlanService.getPlan', () => {
  it('should read questions typed by hand as the plan', async () => {
    const plan = await build({
      chatQuestions: ['Are you open to moving to {location}?'],
      jobLocation: 'Pune',
    }).getPlan(WORKSPACE_ID, 'p1');

    expect(plan?.questions.map(({ text }) => text)).toEqual([
      'Are you open to moving to Pune?',
    ]);
  });

  it('should never ask for an Aadhaar number', async () => {
    const plan = await build({
      chatQuestions: ['Share your Aadhaar number', 'Notice period?'],
    }).getPlan(WORKSPACE_ID, 'p1');

    expect(plan?.questions).toHaveLength(1);
  });

  it('should be null when the project has no questions', async () => {
    await expect(build().getPlan(WORKSPACE_ID, 'p1')).resolves.toBeNull();
  });
});
