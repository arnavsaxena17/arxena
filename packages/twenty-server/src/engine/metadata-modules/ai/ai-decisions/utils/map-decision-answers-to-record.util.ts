import { DECISION_BOOLEAN_PROBABILITY_THRESHOLD } from 'src/engine/metadata-modules/ai/ai-decisions/constants/decisions.const';
import {
  type DecisionAnswer,
  type DecisionAnswers,
} from 'src/engine/metadata-modules/ai/ai-decisions/types/decision.type';

export type MapDecisionAnswersOptions = {
  booleanProbabilityThreshold?: number;
  // A field named here uses its own bar; the rest use the default above
  booleanProbabilityThresholds?: Record<string, number>;
};

const mapSingleAnswer = (
  answer: DecisionAnswer,
  booleanProbabilityThreshold: number,
): boolean | number | string | null => {
  if (answer.type === 'boolean') {
    return answer.probability >= booleanProbabilityThreshold;
  }

  if (answer.type === 'choice') {
    return answer.choice;
  }

  if (answer.type === 'score') {
    return answer.score;
  }

  return null;
};

export const mapDecisionAnswersToRecord = (
  answers: DecisionAnswers,
  options?: MapDecisionAnswersOptions,
): Record<string, boolean | number | string | null> => {
  const booleanProbabilityThreshold =
    options?.booleanProbabilityThreshold ??
    DECISION_BOOLEAN_PROBABILITY_THRESHOLD;

  return Object.fromEntries(
    Object.entries(answers).map(([fieldName, answer]) => [
      fieldName,
      mapSingleAnswer(
        answer,
        options?.booleanProbabilityThresholds?.[fieldName] ??
          booleanProbabilityThreshold,
      ),
    ]),
  );
};
