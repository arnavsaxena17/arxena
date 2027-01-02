import { type DecisionBooleanQuestion } from 'src/engine/metadata-modules/ai/ai-decisions/types/decision.type';

export type ReplyCheckPrompt = {
  questions: Record<string, DecisionBooleanQuestion>;
  // What to tell the model to avoid, by question key
  avoid: Record<string, string>;
  // The only lane a question is asked in, for questions with a "Lane:" line
  lanes: Record<string, string>;
  revise: string;
  restart: string;
};

const readField = (key: string, body: string, field: string): string => {
  const value = body
    .split('\n')
    .find((line) => line.startsWith(`${field}: `))
    ?.slice(field.length + 2)
    .trim();

  if (!value) {
    throw new Error(`reply-check.md: "${key}" has no "${field}:" line`);
  }

  return value;
};

// reply-check.md holds all the wording, so it can change without touching code:
// two sections are notes to the model, every other one is a question.
export const parseReplyCheckPrompt = (markdown: string): ReplyCheckPrompt => {
  const prompt: ReplyCheckPrompt = {
    questions: {},
    avoid: {},
    lanes: {},
    revise: '',
    restart: '',
  };

  for (const section of markdown.split(/^## /m).slice(1)) {
    const lineEnd = section.indexOf('\n');
    const key = section.slice(0, lineEnd).trim();
    const body = section.slice(lineEnd + 1).trim();

    if (key === 'revise' || key === 'restart') {
      prompt[key] = body;
      continue;
    }

    prompt.questions[key] = {
      type: 'boolean',
      instructions: readField(key, body, 'Question'),
      criteria: {
        true: readField(key, body, 'Yes'),
        false: readField(key, body, 'No'),
      },
    };
    prompt.avoid[key] = readField(key, body, 'Avoid');

    if (body.startsWith('Lane: ')) {
      prompt.lanes[key] = readField(key, body, 'Lane');
    }
  }

  if (!prompt.revise || !prompt.restart) {
    throw new Error('reply-check.md needs a "revise" and a "restart" section');
  }

  return prompt;
};
