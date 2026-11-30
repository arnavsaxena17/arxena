import {
  fromDecisionWireAnswers,
  toDecisionWireQuestions,
} from 'src/engine/metadata-modules/ai/ai-decisions/utils/map-decision-wire.util';

describe('map-decision-wire', () => {
  it('should map boolean questions to noul and noul answers back to boolean', () => {
    expect(
      toDecisionWireQuestions({
        isFit: {
          type: 'boolean',
          instructions: 'Is this person a fit?',
        },
        seniority: {
          type: 'choice',
          instructions: 'Pick seniority',
          criteria: { junior: 'junior', senior: 'senior' },
        },
      }),
    ).toEqual({
      isFit: {
        type: 'noul',
        instructions: 'Is this person a fit?',
        criteria: { true: 'true', false: 'false' },
      },
      seniority: {
        type: 'choice',
        instructions: 'Pick seniority',
        criteria: { junior: 'junior', senior: 'senior' },
      },
    });

    expect(
      fromDecisionWireAnswers({
        isFit: { type: 'noul', noul: 0.82 },
        seniority: { type: 'choice', choice: 'senior' },
      }),
    ).toEqual({
      isFit: { type: 'boolean', probability: 0.82 },
      seniority: {
        type: 'choice',
        choice: 'senior',
        probabilities: {},
      },
    });
  });

  it('should drop refusals instead of treating them as a negative answer', () => {
    expect(
      fromDecisionWireAnswers({
        isFit: { type: 'refusal' },
        seniority: { type: 'choice', choice: 'senior' },
      }),
    ).toEqual({
      seniority: {
        type: 'choice',
        choice: 'senior',
        probabilities: {},
      },
    });
  });
});
