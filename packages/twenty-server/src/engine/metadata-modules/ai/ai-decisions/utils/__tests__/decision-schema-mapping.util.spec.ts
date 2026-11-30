import {
  canUseDecisionsForFilterFields,
  isDecisionCompatibleFilterField,
  isDecisionOnlyAgentSchema,
  mapAgentSchemaToDecisionQuestions,
  mapFilterFieldsToDecisionQuestions,
} from 'src/engine/metadata-modules/ai/ai-decisions/utils/map-decision-schema-to-questions.util';
import { mapDecisionAnswersToRecord } from 'src/engine/metadata-modules/ai/ai-decisions/utils/map-decision-answers-to-record.util';
import { isDecisionModelId } from 'src/engine/metadata-modules/ai/ai-decisions/utils/is-decision-model-id.util';

describe('isDecisionModelId', () => {
  it('should match the decisions pseudo id and legacy jev aliases', () => {
    expect(isDecisionModelId('decisions')).toBe(true);
    expect(isDecisionModelId('typesafe-ai/jev')).toBe(true);
    expect(isDecisionModelId('jev')).toBe(true);
    expect(isDecisionModelId('typesafe/jev-1.13')).toBe(true);
    expect(isDecisionModelId('openrouter/typesafe/jev-1.13')).toBe(true);
  });

  it('should reject chat models', () => {
    expect(isDecisionModelId('openai/gpt-4o')).toBe(false);
    expect(isDecisionModelId(undefined)).toBe(false);
  });
});

describe('mapDecisionSchemaToQuestions', () => {
  it('should map boolean and enum filter fields', () => {
    expect(
      canUseDecisionsForFilterFields([
        { name: 'isFit', type: 'boolean', description: 'Is a fit?' },
        {
          name: 'seniority',
          type: 'enum',
          enumValues: ['junior', 'senior'],
        },
      ]),
    ).toBe(true);

    expect(
      isDecisionCompatibleFilterField({ name: 'notes', type: 'text' }),
    ).toBe(false);

    const questions = mapFilterFieldsToDecisionQuestions(
      [
        { name: 'isFit', type: 'boolean', description: 'Is a fit?' },
        {
          name: 'seniority',
          type: 'enum',
          enumValues: ['junior', 'senior'],
        },
      ],
      'Evaluate the candidate.',
    );

    expect(questions.isFit).toEqual({
      type: 'boolean',
      instructions: 'Is a fit?',
    });
    expect(questions.seniority).toEqual({
      type: 'choice',
      instructions:
        'Evaluate the candidate.\n\nDecide the value for "seniority".',
      criteria: { junior: 'junior', senior: 'senior' },
    });
  });

  it('should map decision-only agent schemas', () => {
    const schema = {
      type: 'object' as const,
      properties: {
        matches: { type: 'boolean' as const, description: 'Matches ICP?' },
        score: { type: 'number' as const },
      },
      additionalProperties: false as const,
    };

    expect(isDecisionOnlyAgentSchema(schema)).toBe(true);
    expect(
      isDecisionOnlyAgentSchema({
        type: 'object',
        properties: { message: { type: 'string' } },
      }),
    ).toBe(false);

    const questions = mapAgentSchemaToDecisionQuestions(schema, 'From tools');

    expect(questions.matches?.type).toBe('boolean');
    expect(questions.score?.type).toBe('score');
  });
});

describe('mapDecisionAnswersToRecord', () => {
  it('should map boolean, choice, and score answers', () => {
    expect(
      mapDecisionAnswersToRecord({
        matches: { type: 'boolean', probability: 0.9 },
        route: {
          type: 'choice',
          choice: 'billing',
          probabilities: { billing: 1, shipping: 0 },
        },
        score: {
          type: 'score',
          score: 7.5,
          probabilities: { '7': 0.5, '8': 0.5 },
        },
      }),
    ).toEqual({
      matches: true,
      route: 'billing',
      score: 7.5,
    });
  });

  it('should honour per-field boolean thresholds', () => {
    expect(
      mapDecisionAnswersToRecord(
        { matches: { type: 'boolean', probability: 0.6 } },
        { booleanProbabilityThresholds: { matches: 0.7 } },
      ),
    ).toEqual({ matches: false });
  });
});
