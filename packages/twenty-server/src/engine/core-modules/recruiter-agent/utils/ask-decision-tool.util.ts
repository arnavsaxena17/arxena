import { isDefined } from 'twenty-shared/utils';
import { z } from 'zod';

import { type ToolOutput } from 'src/engine/core-modules/tool/types/tool-output.type';
import {
  type DecisionAnswer,
  type DecisionEvaluateRequest,
  type DecisionEvaluateResponse,
  type DecisionQuestions,
} from 'src/engine/metadata-modules/ai/ai-decisions/types/decision.type';

const MAX_ITEMS = 30;
const MAX_QUESTIONS = 8;
// Each item is its own request; more at once gets rate limited
const MAX_PARALLEL_REQUESTS = 10;

const keySchema = z
  .string()
  .regex(/^[A-Za-z][A-Za-z0-9_]{0,39}$/)
  .describe('Short name for the answer, e.g. needs_action');

const questionSchema = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('yes_no'),
    key: keySchema,
    question: z.string().min(1),
    yes: z.string().min(1).optional().describe('What counts as yes'),
    no: z.string().min(1).optional().describe('What counts as no'),
  }),
  z.object({
    type: z.literal('choice'),
    key: keySchema,
    question: z.string().min(1),
    options: z
      .array(
        z.object({
          name: z.string().min(1),
          meaning: z.string().min(1).describe('When this option is right'),
        }),
      )
      .min(2)
      .max(12),
  }),
  z.object({
    type: z.literal('score'),
    key: keySchema,
    question: z.string().min(1),
    levels: z
      .array(z.string().min(1))
      .min(2)
      .max(11)
      .describe('What each level means, lowest first'),
  }),
]);

const hasUniqueValues = (values: string[]): boolean =>
  new Set(values).size === values.length;

export const askDecisionSchema = z.object({
  items: z
    .array(
      z.object({
        id: z
          .string()
          .min(1)
          .describe('Your own id for it, e.g. the candidateId'),
        facts: z
          .string()
          .min(1)
          .max(8_000)
          .describe(
            'Everything needed to answer, in plain text. The model sees nothing else and cannot look anything up, so include the current date when time matters.',
          ),
      }),
    )
    .min(1)
    .max(MAX_ITEMS)
    .refine((items) => hasUniqueValues(items.map(({ id }) => id)), {
      message: 'Each item needs its own id',
    }),
  questions: z
    .array(questionSchema)
    .min(1)
    .max(MAX_QUESTIONS)
    .refine((questions) => hasUniqueValues(questions.map(({ key }) => key)), {
      message: 'Each question needs its own key',
    })
    .describe('Asked about every item'),
  model: z
    .enum(['default', 'gemini'])
    .default('default')
    .describe(
      'gemini: when the answer depends on knowing companies, or the facts are raw records with dates to work out',
    ),
});

export type AskDecisionInput = z.infer<typeof askDecisionSchema>;

const GEMINI_DECISION_MODEL = 'google/gemini-decision-2';

const toDecisionQuestions = (
  questions: AskDecisionInput['questions'],
): DecisionQuestions =>
  Object.fromEntries(
    questions.map((question) => {
      switch (question.type) {
        case 'yes_no':
          return [
            question.key,
            {
              type: 'boolean' as const,
              instructions: question.question,
              criteria: {
                true: question.yes ?? 'Yes',
                false: question.no ?? 'No',
              },
            },
          ];
        case 'choice':
          return [
            question.key,
            {
              type: 'choice' as const,
              instructions: question.question,
              criteria: Object.fromEntries(
                question.options.map(({ name, meaning }) => [name, meaning]),
              ),
            },
          ];
        case 'score':
          return [
            question.key,
            {
              type: 'score' as const,
              instructions: question.question,
              criteria: question.levels,
            },
          ];
      }
    }),
  );

const round = (value: number): number => Math.round(value * 100) / 100;

const describeAnswer = (answer: DecisionAnswer) => {
  switch (answer.type) {
    case 'boolean':
      return { probabilityOfYes: round(answer.probability) };
    case 'choice': {
      const probability = answer.probabilities[answer.choice];

      return {
        choice: answer.choice,
        probability: isDefined(probability) ? round(probability) : null,
      };
    }
    case 'score':
      // The model counts levels from 0
      return { level: round(answer.score + 1) };
  }
};

// A question about many things at once, answered by a decision model. The
// questions and options are the agent's; nothing here knows about recruiting.
export const runAskDecision = async ({
  input,
  evaluate,
}: {
  input: AskDecisionInput;
  evaluate: (
    request: DecisionEvaluateRequest,
  ) => Promise<DecisionEvaluateResponse>;
}): Promise<ToolOutput> => {
  const questions = toDecisionQuestions(input.questions);
  const settled: PromiseSettledResult<DecisionEvaluateResponse>[] = [];

  for (
    let start = 0;
    start < input.items.length;
    start += MAX_PARALLEL_REQUESTS
  ) {
    settled.push(
      ...(await Promise.allSettled(
        input.items
          .slice(start, start + MAX_PARALLEL_REQUESTS)
          .map(({ facts }) =>
            evaluate({
              state: facts,
              questions,
              ...(input.model === 'gemini' && { model: GEMINI_DECISION_MODEL }),
            }),
          ),
      )),
    );
  }

  const firstFailure = settled.find((result) => result.status === 'rejected');

  if (firstFailure && settled.every(({ status }) => status === 'rejected')) {
    return {
      success: false,
      message: 'The decision model answered nothing. Judge these yourself.',
      error:
        firstFailure.reason instanceof Error
          ? firstFailure.reason.message
          : String(firstFailure.reason),
    };
  }

  const items = input.items.map(({ id }, index) => {
    const result = settled[index];
    const answers =
      result.status === 'fulfilled' ? result.value.answers : undefined;
    // Never let a missing answer read as a no
    const unanswered = input.questions
      .map(({ key }) => key)
      .filter((key) => !isDefined(answers?.[key]));

    return {
      id,
      answers: Object.fromEntries(
        Object.entries(answers ?? {}).map(([key, answer]) => [
          key,
          describeAnswer(answer),
        ]),
      ),
      ...(unanswered.length > 0 && { unanswered }),
    };
  });
  const incomplete = items.filter(({ unanswered }) => unanswered).length;

  return {
    success: true,
    message: `Answered for ${items.length - incomplete} of ${items.length} item(s).${incomplete > 0 ? ' Judge the unanswered ones yourself; no answer is not a no.' : ''}`,
    result: { items },
  };
};
