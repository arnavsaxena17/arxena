import { isDefined } from 'twenty-shared/utils';

import {
  type DecisionAnswer,
  type DecisionAnswers,
  type DecisionQuestion,
  type DecisionQuestions,
} from 'src/engine/metadata-modules/ai/ai-decisions/types/decision.type';

// The Decisions API calls a yes/no question `noul` and answers it with a
// probability. Callers use `boolean` / `probability`; this file is the only
// place that knows the wire spelling.

export type DecisionWireQuestion =
  | {
      type: 'noul';
      instructions: string;
      criteria: { true: string; false: string };
    }
  | {
      type: 'choice';
      instructions: string;
      criteria: Record<string, string>;
    }
  | {
      type: 'score';
      instructions: string;
      criteria: string[];
    };

export type DecisionWireAnswer = {
  type?: string;
  noul?: number;
  choice?: string;
  score?: number;
  probability?: number;
  probabilities?: Record<string, number>;
};

const DEFAULT_NOUL_CRITERIA = {
  true: 'true',
  false: 'false',
} as const;

export const toDecisionWireQuestion = (
  question: DecisionQuestion,
): DecisionWireQuestion => {
  if (question.type === 'boolean') {
    return {
      type: 'noul',
      instructions: question.instructions,
      criteria: question.criteria ?? DEFAULT_NOUL_CRITERIA,
    };
  }

  return question;
};

export const toDecisionWireQuestions = (
  questions: DecisionQuestions,
): Record<string, DecisionWireQuestion> =>
  Object.fromEntries(
    Object.entries(questions).map(([questionId, question]) => [
      questionId,
      toDecisionWireQuestion(question),
    ]),
  );

export const fromDecisionWireAnswer = (
  answer: DecisionWireAnswer,
): DecisionAnswer | null => {
  if (answer.type === 'noul' && typeof answer.noul === 'number') {
    return { type: 'boolean', probability: answer.noul };
  }

  if (answer.type === 'boolean' && typeof answer.probability === 'number') {
    return { type: 'boolean', probability: answer.probability };
  }

  if (answer.type === 'choice' && typeof answer.choice === 'string') {
    return {
      type: 'choice',
      choice: answer.choice,
      probabilities: answer.probabilities ?? {},
    };
  }

  if (answer.type === 'score' && typeof answer.score === 'number') {
    return {
      type: 'score',
      score: answer.score,
      probabilities: answer.probabilities ?? {},
    };
  }

  // A refusal, or an unexpected type, is "not answered" — never a negative
  // verdict. Callers fail closed on a missing answer.
  return null;
};

export const fromDecisionWireAnswers = (
  answers: Record<string, DecisionWireAnswer>,
): DecisionAnswers => {
  const mapped: DecisionAnswers = {};

  for (const [questionId, answer] of Object.entries(answers)) {
    const mappedAnswer = fromDecisionWireAnswer(answer);

    if (isDefined(mappedAnswer)) {
      mapped[questionId] = mappedAnswer;
    }
  }

  return mapped;
};
