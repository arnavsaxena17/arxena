// The questions a role's candidates are asked, written by the recruiter or the
// main agent, with what each one tests and which answer rules someone out.
//
// project.chatQuestions is the list. The plan on
// project.outreachConfig.screeningPlan holds the notes on those questions, so
// both are read together through resolveScreeningPlan.

import { questionTextToKey } from '../utils/otherFields';

export type ScreeningQuestion = {
  // Stable key. Also the otherFields key the answer is stored under.
  id: string;
  text: string;
  // What the question tests, and what a good answer shows
  tests: string;
  // The answer that rules a candidate out, when there is one
  disqualifyingAnswer?: string | null;
};

export type ScreeningPlan = {
  v: 1;
  // What success in the role looks like, so the recruiter can see the reasoning
  successDefinition: string;
  questions: ScreeningQuestion[];
  // Facts that rule a candidate out whichever question brings them up
  disqualifiers: string[];
  generatedAt: string;
  generatedBy: 'recruiter' | 'agent';
};

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const readString = (value: unknown): string =>
  typeof value === 'string' ? value.trim() : '';

const readStringList = (value: unknown): string[] =>
  Array.isArray(value)
    ? value.map(readString).filter((item) => item.length > 0)
    : [];

const withoutNumber = (text: string): string => text.replace(/^\d+\.\s*/, '');

export const screeningQuestionKey = (text: string): string =>
  questionTextToKey(withoutNumber(text.trim()));

const parseQuestion = (value: unknown): ScreeningQuestion | null => {
  if (!isRecord(value)) {
    return null;
  }

  const text = readString(value.text);
  const id = readString(value.id) || questionTextToKey(text);

  if (!text || !id) {
    return null;
  }

  // Older plans kept the strong answer apart from what the question tests
  const tests = [readString(value.tests), readString(value.strongAnswer)]
    .filter((part) => part.length > 0)
    .join('. Good answer: ');

  return {
    id,
    text,
    tests,
    disqualifyingAnswer: readString(value.disqualifyingAnswer) || null,
  };
};

export const parseScreeningPlan = (value: unknown): ScreeningPlan | null => {
  if (!isRecord(value)) {
    return null;
  }

  const questions = Array.isArray(value.questions)
    ? value.questions
        .map(parseQuestion)
        .filter((question): question is ScreeningQuestion => question !== null)
    : [];

  if (questions.length === 0) {
    return null;
  }

  // Older plans kept the disqualifiers under a rubric
  const disqualifiers = isRecord(value.rubric)
    ? value.rubric.disqualifiers
    : value.disqualifiers;

  return {
    v: 1,
    successDefinition: readString(value.successDefinition),
    questions,
    disqualifiers: readStringList(disqualifiers),
    generatedAt: readString(value.generatedAt) || new Date(0).toISOString(),
    generatedBy: value.generatedBy === 'recruiter' ? 'recruiter' : 'agent',
  };
};

export const screeningPlanToChatQuestions = (plan: ScreeningPlan): string[] =>
  plan.questions.map((question) => question.text);

// The one list: the project's questions, each with the plan's notes when it has
// them. A question the recruiter typed by hand simply has no notes.
export const resolveScreeningPlan = (
  plan: ScreeningPlan | null | undefined,
  chatQuestions: unknown,
): ScreeningPlan | null => {
  const texts = readStringList(chatQuestions).map(withoutNumber);

  if (texts.length === 0) {
    return plan ?? null;
  }

  const notesByKey = new Map(
    (plan?.questions ?? []).map((question) => [
      screeningQuestionKey(question.text),
      question,
    ]),
  );

  return {
    v: 1,
    successDefinition: plan?.successDefinition ?? '',
    questions: texts.map(
      (text) =>
        notesByKey.get(screeningQuestionKey(text)) ?? {
          id: screeningQuestionKey(text),
          text,
          tests: '',
          disqualifyingAnswer: null,
        },
    ),
    disqualifiers: plan?.disqualifiers ?? [],
    generatedAt: plan?.generatedAt ?? new Date(0).toISOString(),
    generatedBy: plan?.generatedBy ?? 'recruiter',
  };
};

// The plan as prompt text for the candidate chat. Only what is still open is
// listed, so a resumed chat does not start the list again.
export const buildScreeningPlanPrompt = ({
  plan,
  answeredQuestionIds = [],
}: {
  plan: ScreeningPlan;
  answeredQuestionIds?: string[];
}): string => {
  const answered = new Set(answeredQuestionIds);
  const remaining = plan.questions.filter(({ id }) => !answered.has(id));

  if (remaining.length === 0) {
    return 'Everything on the list has been answered. Do not ask it again.';
  }

  return [
    ...remaining.flatMap((question) => [
      `- ${question.text}`,
      ...(question.tests ? [`  Tests: ${question.tests}`] : []),
      ...(question.disqualifyingAnswer
        ? [`  Rules them out: ${question.disqualifyingAnswer}`]
        : []),
    ]),
    ...(plan.disqualifiers.length > 0
      ? [`Also rules them out: ${plan.disqualifiers.join('; ')}`]
      : []),
  ].join('\n');
};
