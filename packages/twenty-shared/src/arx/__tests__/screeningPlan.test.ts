import {
  buildScreeningPlanPrompt,
  buildScreeningVerdictPrompt,
  parseScreeningPlan,
  resolveScreeningPlanMode,
  screeningPlanToChatQuestions,
  type ScreeningPlan,
} from '../screeningPlan';
import { parseOutreachConfig } from '../outreachConfig';

const plan: ScreeningPlan = {
  v: 1,
  mode: 'per_project',
  successDefinition: 'Runs the plant without unplanned downtime',
  capabilities: ['Kiln operations', 'Unionised workforce'],
  failureModes: ['Wrong scale', 'Title inflation'],
  assumptions: ['Budget not given'],
  questions: [
    {
      id: 'current_ctc',
      kind: 'knockout',
      text: 'What is your current CTC and expectation?',
      tests: 'Compensation fit',
      strongAnswer: 'Current and expected, in the same band',
      redFlags: ['Will not share'],
      weight: 3,
      disqualifyingAnswer: 'expecting 2x',
    },
    {
      id: 'plant_output',
      kind: 'capability',
      text: 'How many people reported to you, and what was the plant output?',
      tests: 'Scale',
      strongAnswer: 'Numbers for both',
      redFlags: ['No numbers'],
      weight: 2,
      disqualifyingAnswer: null,
    },
  ],
  rubric: {
    scale: '0 = none, 1 = partial, 2 = specific',
    disqualifiers: ['will not relocate'],
  },
  generatedAt: '2026-01-01T00:00:00.000Z',
  generatedBy: 'agent',
};

describe('parseScreeningPlan', () => {
  it('should round-trip a plan', () => {
    expect(parseScreeningPlan(plan)).toEqual(plan);
  });

  it('should drop the pass score an older plan saved', () => {
    expect(
      parseScreeningPlan({ ...plan, rubric: { ...plan.rubric, passScore: 6 } }),
    ).toEqual(plan);
  });

  it('should return null for a plan with no questions', () => {
    expect(parseScreeningPlan({ ...plan, questions: [] })).toBeNull();
    expect(parseScreeningPlan(null)).toBeNull();
    expect(parseScreeningPlan('nope')).toBeNull();
  });

  it('should derive a missing question id from its text', () => {
    const parsed = parseScreeningPlan({
      ...plan,
      questions: [{ ...plan.questions[0], id: '' }],
    });

    expect(parsed?.questions[0].id).toBe(
      'what_is_your_current_ctc_and_expectation',
    );
  });

  it('should clamp weights and default them by kind', () => {
    const parsed = parseScreeningPlan({
      ...plan,
      questions: [
        { ...plan.questions[0], weight: 9 },
        { ...plan.questions[1], weight: undefined },
      ],
    });

    expect(parsed?.questions[0].weight).toBe(3);
    expect(parsed?.questions[1].weight).toBe(2);
  });

  it('should default an unknown mode to per_project', () => {
    expect(resolveScreeningPlanMode('nonsense')).toBe('per_project');
    expect(resolveScreeningPlanMode('per_candidate')).toBe('per_candidate');
  });

  it('should be readable from outreachConfig', () => {
    expect(
      parseOutreachConfig({ v: 1, screeningPlan: plan })?.screeningPlan,
    ).toEqual(plan);
  });
});

describe('buildScreeningVerdictPrompt', () => {
  const prompt = buildScreeningVerdictPrompt({
    plan,
    answers: [
      { questionId: 'current_ctc', score: 2, answer: 'I never said 2x' },
    ],
  });

  it('should show the answer, what rules it out and what is unanswered', () => {
    expect(prompt).toContain('"I never said 2x" (chat score 2)');
    expect(prompt).toContain('Rules them out: expecting 2x');
    expect(prompt).toContain('Rules a candidate out: will not relocate');
    expect(prompt).toContain('Not answered yet');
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
    expect(prompt).toContain('record_screening_answer');
  });

  it('should say so when every question is answered', () => {
    expect(
      buildScreeningPlanPrompt({
        plan,
        answeredQuestionIds: ['current_ctc', 'plant_output'],
      }),
    ).toContain('All screening questions are answered');
  });
});

describe('screeningPlanToChatQuestions', () => {
  it('should keep the question order', () => {
    expect(screeningPlanToChatQuestions(plan)).toEqual([
      'What is your current CTC and expectation?',
      'How many people reported to you, and what was the plant output?',
    ]);
  });
});
