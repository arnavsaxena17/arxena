import { type ScreeningPlan } from 'twenty-shared/arx';

import { ScreeningPlanService } from 'src/engine/core-modules/recruiter-agent/services/screening-plan.service';

const generated = {
  successDefinition: 'Runs the plant without unplanned downtime',
  capabilities: ['Kiln operations'],
  failureModes: ['Wrong scale'],
  assumptions: ['Budget not given'],
  questions: [
    {
      kind: 'knockout' as const,
      text: 'What is your current CTC and expectation?',
      tests: 'Compensation fit',
      strongAnswer: 'Current and expected, in band',
      redFlags: ['Will not share'],
      weight: 3,
      disqualifyingAnswer: 'expecting 2x',
    },
    {
      kind: 'capability' as const,
      text: 'How many people reported to you?',
      tests: 'Scale',
      strongAnswer: 'A number',
      redFlags: ['No numbers'],
      weight: 2,
      disqualifyingAnswer: '',
    },
  ],
  rubric: {
    scale: '0 = none, 1 = partial, 2 = specific',
    passScore: 99,
    disqualifiers: ['will not relocate'],
  },
};

describe('ScreeningPlanService.buildPlan', () => {
  const service = new ScreeningPlanService(
    {} as never,
    {} as never,
    {} as never,
  );

  it('should give every question a stable id from its text', () => {
    const plan = service.buildPlan({ generated, mode: 'per_project' });

    expect(plan.questions.map((question) => question.id)).toEqual([
      'what_is_your_current_ctc_and_expectation',
      'how_many_people_reported_to_you',
    ]);
  });

  it('should drop an empty disqualifying answer', () => {
    const plan = service.buildPlan({ generated, mode: 'per_project' });

    expect(plan.questions[1].disqualifyingAnswer).toBeNull();
  });

  it('should cap the pass score at the maximum', () => {
    const plan = service.buildPlan({ generated, mode: 'per_project' });

    // 3 × 2 + 2 × 2 = 10
    expect(plan.rubric.passScore).toBe(10);
  });

  it('should keep the mode it was generated for', () => {
    const plan: ScreeningPlan = service.buildPlan({
      generated,
      mode: 'per_candidate',
    });

    expect(plan.mode).toBe('per_candidate');
    expect(plan.generatedBy).toBe('agent');
  });

  it('should refuse a plan with no questions', () => {
    expect(() =>
      service.buildPlan({
        generated: { ...generated, questions: [] },
        mode: 'per_project',
      }),
    ).toThrow('no questions');
  });
});
