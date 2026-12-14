import {
  buildScreeningPlanPrompt,
  computeScreeningMaxScore,
  parseScreeningPlan,
  resolveScreeningPlanMode,
  scoreScreeningAnswers,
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
    passScore: 6,
    disqualifiers: ['will not relocate'],
  },
  generatedAt: '2026-01-01T00:00:00.000Z',
  generatedBy: 'agent',
};

describe('parseScreeningPlan', () => {
  it('should round-trip a plan', () => {
    expect(parseScreeningPlan(plan)).toEqual(plan);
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
    expect(parseOutreachConfig({ v: 1, screeningPlan: plan })?.screeningPlan)
      .toEqual(plan);
  });
});

describe('scoreScreeningAnswers', () => {
  it('should pass when the total reaches the pass score', () => {
    const result = scoreScreeningAnswers({
      plan,
      answers: [
        { questionId: 'current_ctc', score: 2, answer: '40L, expecting 48L' },
        { questionId: 'plant_output', score: 2, answer: '120 people, 400t/day' },
      ],
    });

    expect(result.total).toBe(10);
    expect(result.maxScore).toBe(10);
    expect(result.outcome).toBe('pass');
  });

  it('should fail when the total is below the pass score', () => {
    const result = scoreScreeningAnswers({
      plan,
      answers: [
        { questionId: 'current_ctc', score: 1, answer: '40L' },
        { questionId: 'plant_output', score: 1, answer: 'a large team' },
      ],
    });

    expect(result.total).toBe(5);
    expect(result.outcome).toBe('fail');
  });

  it('should be incomplete while a question is unanswered', () => {
    const result = scoreScreeningAnswers({
      plan,
      answers: [{ questionId: 'current_ctc', score: 2, answer: '40L' }],
    });

    expect(result.outcome).toBe('incomplete');
    expect(result.unanswered).toEqual(['plant_output']);
  });

  it('should fail on a disqualifying answer whatever the total', () => {
    const result = scoreScreeningAnswers({
      plan,
      answers: [
        {
          questionId: 'current_ctc',
          score: 2,
          answer: 'Currently 40L, expecting 2x',
        },
        { questionId: 'plant_output', score: 2, answer: '120 people, 400t/day' },
      ],
    });

    expect(result.total).toBe(10);
    expect(result.outcome).toBe('fail');
    expect(result.disqualifiedBy).toEqual(['current_ctc']);
  });

  it('should clamp a score above the scale', () => {
    const result = scoreScreeningAnswers({
      plan,
      answers: [
        { questionId: 'current_ctc', score: 9, answer: '40L' },
        { questionId: 'plant_output', score: 2, answer: '120 people' },
      ],
    });

    expect(result.total).toBe(10);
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

  it('should compute the maximum score from the weights', () => {
    expect(computeScreeningMaxScore(plan)).toBe(10);
  });
});
