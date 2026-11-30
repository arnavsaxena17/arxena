// Caller-facing decision types. They stay model-independent: a yes/no question
// is a `boolean` question and its answer carries a `probability`, whichever
// decision model answered. DecisionsService translates to and from the wire
// format (`noul`) internally.

export type DecisionBooleanQuestion = {
  type: 'boolean';
  instructions: string;
  criteria?: {
    true: string;
    false: string;
  };
};

export type DecisionChoiceQuestion = {
  type: 'choice';
  instructions: string;
  criteria: Record<string, string>;
};

export type DecisionScoreQuestion = {
  type: 'score';
  instructions: string;
  criteria: string[];
};

export type DecisionQuestion =
  | DecisionBooleanQuestion
  | DecisionChoiceQuestion
  | DecisionScoreQuestion;

export type DecisionQuestions = Record<string, DecisionQuestion>;

export type DecisionBooleanAnswer = {
  type: 'boolean';
  probability: number;
};

export type DecisionChoiceAnswer = {
  type: 'choice';
  choice: string;
  probabilities: Record<string, number>;
};

export type DecisionScoreAnswer = {
  type: 'score';
  score: number;
  probabilities: Record<string, number>;
};

export type DecisionAnswer =
  | DecisionBooleanAnswer
  | DecisionChoiceAnswer
  | DecisionScoreAnswer;

export type DecisionAnswers = Record<string, DecisionAnswer>;

export type DecisionEvaluateRequest = {
  // Omit to use the instance's configured decision model.
  model?: string;
  state: string | Record<string, unknown> | unknown[];
  questions: DecisionQuestions;
};

export type DecisionUsage = {
  inputTokens?: number;
  outputTokens?: number;
  // Exact credits charged by the gateway, when reported.
  costUsd?: number;
};

export type DecisionEvaluateResponse = {
  model: string;
  answers: DecisionAnswers;
  usage?: DecisionUsage;
};
