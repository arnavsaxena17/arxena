import { parseOutreachConfig } from '../outreachConfig';
import {
  buildScreeningPlanPrompt,
  parseScreeningPlan,
  resolveScreeningPlan,
  type ScreeningPlan,
  screeningPlanToChatQuestions,
} from '../screeningPlan';

const plan: ScreeningPlan = {
  v: 1,
  successDefinition: 'Runs the plant without unplanned downtime',
  questions: [
    {
      id: 'current_ctc',
      text: 'What is your current CTC and expectation?',
      tests: 'Compensation fit',
      disqualifyingAnswer: 'expecting 2x',
    },
    {
      id: 'plant_output',
      text: 'How many people reported to you, and what was the plant output?',
      tests: 'Scale',
      disqualifyingAnswer: null,
    },
  ],
  disqualifiers: ['will not relocate'],
  generatedAt: '2026-01-01T00:00:00.000Z',
  generatedBy: 'agent',
};

describe('parseScreeningPlan', () => {
  it('should round-trip a plan', () => {
    expect(parseScreeningPlan(plan)).toEqual(plan);
    expect(
      parseOutreachConfig({ v: 1, screeningPlan: plan })?.screeningPlan,
    ).toEqual(plan);
  });

  it('should return null for a plan with no questions', () => {
    expect(parseScreeningPlan({ ...plan, questions: [] })).toBeNull();
    expect(parseScreeningPlan(null)).toBeNull();
    expect(parseScreeningPlan('nope')).toBeNull();
  });

  it('should read a plan saved in the older shape', () => {
    const parsed = parseScreeningPlan({
      ...plan,
      mode: 'per_project',
      questions: [
        {
          ...plan.questions[1],
          id: '',
          kind: 'capability',
          strongAnswer: 'Numbers for both',
          weight: 2,
        },
      ],
      disqualifiers: undefined,
      rubric: { scale: '0-2', disqualifiers: ['will not relocate'] },
    });

    expect(parsed?.disqualifiers).toEqual(['will not relocate']);
    expect(parsed?.questions[0]).toEqual({
      id: 'how_many_people_reported_to_you_and_what_was_the_plant_output',
      text: plan.questions[1].text,
      tests: 'Scale. Good answer: Numbers for both',
      disqualifyingAnswer: null,
    });
  });
});

describe('resolveScreeningPlan', () => {
  it('should follow the project questions and keep the notes on them', () => {
    const resolved = resolveScreeningPlan(plan, [
      '1. Which shift do you prefer?',
      `2. ${plan.questions[0].text}`,
    ]);

    expect(resolved?.questions.map(({ text, tests }) => [text, tests])).toEqual(
      [
        ['Which shift do you prefer?', ''],
        [plan.questions[0].text, 'Compensation fit'],
      ],
    );
  });

  it('should be null when nothing is set', () => {
    expect(resolveScreeningPlan(null, null)).toBeNull();
  });
});

describe('buildScreeningPlanPrompt', () => {
  it('should list only the questions still to ask', () => {
    const prompt = buildScreeningPlanPrompt({
      plan,
      answeredQuestionIds: ['current_ctc'],
    });

    expect(prompt).not.toContain('current CTC');
    expect(prompt).toContain('How many people reported to you');
    expect(prompt).toContain('will not relocate');
  });

  it('should say so when every question is answered', () => {
    expect(
      buildScreeningPlanPrompt({
        plan,
        answeredQuestionIds: ['current_ctc', 'plant_output'],
      }),
    ).toContain('has been answered');
  });
});

describe('screeningPlanToChatQuestions', () => {
  it('should keep the question order', () => {
    expect(screeningPlanToChatQuestions(plan)).toEqual(
      plan.questions.map(({ text }) => text),
    );
  });
});
