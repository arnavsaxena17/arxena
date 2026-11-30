import { isNonEmptyString } from '@sniptt/guards';
import { isNonEmptyArray } from 'twenty-shared/utils';
import { z } from 'zod';

import {
  ASK_QUESTION_TOOL_NAME,
  type AskQuestionResponse,
  type AskQuestionToolInput,
  type AskQuestionToolResult,
} from 'twenty-shared/ai';

import { definePausingTool } from 'src/engine/metadata-modules/ai/ai-agent-execution/pausing-tools/utils/define-pausing-tool.util';
import {
  type AskQuestionDraftInput,
  askQuestionInputSchema,
  normalizeAskQuestionInput,
} from 'src/engine/metadata-modules/ai/ai-agent-execution/pausing-tools/utils/normalize-ask-question-input.util';

export { ASK_QUESTION_TOOL_NAME };

// The model fills the loose schema; the stored input is the normalized one
const askQuestionCallSchema = z.object({
  header: z.string(),
  question: z.string(),
  options: z.array(
    z.object({
      label: z.string(),
      description: z.string().optional(),
      isRecommended: z.boolean().optional(),
    }),
  ),
  allowMultiSelect: z.boolean().optional(),
  allowFreeText: z.boolean().optional(),
  freeTextHint: z.string().optional(),
});

export const buildAskQuestionPendingOutput = (
  question: AskQuestionToolInput,
): {
  success: true;
  message: string;
  result: AskQuestionToolResult;
} => ({
  success: true,
  message: 'Question presented to the user; awaiting their answer.',
  result: { question, status: 'pending' },
});

const buildAskQuestionOutputSchema = (
  question: AskQuestionToolInput,
): z.ZodType<AskQuestionResponse> =>
  z
    .object({
      selectedOptionIndices: z
        .array(z.number().int())
        .refine((indices) => new Set(indices).size === indices.length, {
          message: 'Each option can be selected only once.',
        }),
      freeText: z.string().optional(),
    })
    .superRefine(({ selectedOptionIndices, freeText }, context) => {
      if (
        selectedOptionIndices.some(
          (optionIndex) =>
            optionIndex < 0 || optionIndex >= question.options.length,
        )
      ) {
        context.addIssue({
          code: 'custom',
          message: 'The answer references an unknown option.',
        });
      }

      if (
        question.allowMultiSelect !== true &&
        selectedOptionIndices.length > 1
      ) {
        context.addIssue({
          code: 'custom',
          message: 'This question allows only one selection.',
        });
      }

      if (
        !isNonEmptyString(freeText?.trim()) &&
        !isNonEmptyArray(selectedOptionIndices)
      ) {
        context.addIssue({ code: 'custom', message: 'Provide an answer.' });
      }
    });

const buildAnswerText = ({
  question,
  answer,
}: {
  question: AskQuestionToolInput;
  answer: AskQuestionResponse;
}) => {
  const freeText = answer.freeText?.trim();
  const value = isNonEmptyString(freeText)
    ? freeText
    : answer.selectedOptionIndices
        .map((optionIndex) => question.options[optionIndex].label)
        .join(', ');

  return `${question.question}\n${value}`;
};

export const ASK_QUESTION_PAUSING_TOOL = definePausingTool<
  AskQuestionToolInput,
  AskQuestionResponse
>({
  inputSchema: askQuestionCallSchema,
  outputSchema: buildAskQuestionOutputSchema,
  complete: async ({ output: answer, input: question }) => ({
    toolResult: {
      success: true,
      message: 'User answered the question.',
      result: {
        question,
        status: 'answered',
        answer,
      } satisfies AskQuestionToolResult,
    },
    answerText: buildAnswerText({ question, answer }),
  }),
  toSkippedToolResult: (question) => ({
    success: true,
    message: 'User skipped the question and sent another message instead.',
    result: { question, status: 'skipped' } satisfies AskQuestionToolResult,
  }),
});

export const createAskQuestionTool = () => ({
  description:
    'Ask the user one multiple-choice question when in doubt: ambiguous intent, conflicting ' +
    'instructions, or a consequential next step without a clear go-ahead. Prefer this over ' +
    'guessing. The conversation pauses until they answer. Do NOT use it for information you ' +
    'could look up with another tool, or for trivial choices with an obvious default. ' +
    'Exception: when Outreach browsing context has no projectId, you MUST ask which project to ' +
    'tag Find results to — a similar project name is not an obvious default. The user can ' +
    'always type a free-form answer instead of picking an option. Every option needs a short ' +
    '`label`; send two to four options.',
  inputSchema: askQuestionInputSchema,
  execute: async (input: AskQuestionDraftInput) =>
    buildAskQuestionPendingOutput(normalizeAskQuestionInput(input)),
});
