// The screening plan for a recruiting project: which questions the candidate
// chat asks, in what order, what each one tests, and how the answers add up to
// a "worth a call?" decision.
//
// Stored on project.outreachConfig.screeningPlan, next to hiringPlan. The
// candidate lane executes the plan; project.chatQuestions stays the editable
// text list and is kept in sync from it, so the existing UI, fuzzy matching and
// otherFields keys keep working.

import { questionTextToKey } from '../utils/otherFields';

export const SCREENING_PLAN_MODES = [
  // The recruiter writes the plan in the JD modal
  'static',
  // The agent generates one plan for the project from the JD and brief
  'per_project',
  // Generated per candidate from the project plan plus that candidate's CV
  'per_candidate',
] as const;

export type ScreeningPlanMode = (typeof SCREENING_PLAN_MODES)[number];

export const DEFAULT_SCREENING_PLAN_MODE: ScreeningPlanMode = 'per_project';

export const SCREENING_PLAN_MODE_LABELS: Record<ScreeningPlanMode, string> = {
  static: 'Same questions for every candidate',
  per_project: 'Generated once for the role',
  per_candidate: 'Personalised from each CV',
};

export const SCREENING_QUESTION_KINDS = ['knockout', 'capability'] as const;

export type ScreeningQuestionKind = (typeof SCREENING_QUESTION_KINDS)[number];

export type ScreeningQuestion = {
  // Stable key. Also the otherFields key the answer is stored under.
  id: string;
  kind: ScreeningQuestionKind;
  // Exactly as it would be sent on WhatsApp
  text: string;
  // What the question tests
  tests: string;
  // What a strong answer looks like
  strongAnswer: string;
  redFlags: string[];
  // 1–3. Knockouts are usually 3, capability questions 1–2.
  weight: number;
  // Knockout only: the answer that disqualifies whatever the score
  disqualifyingAnswer?: string | null;
};

export type ScreeningRubric = {
  // How to score one answer, 0–2
  scale: string;
  // Total needed to move the candidate to a call
  passScore: number;
  // Answers that disqualify whatever the total
  disqualifiers: string[];
};

export type ScreeningPlan = {
  v: 1;
  mode: ScreeningPlanMode;
  // Step 1 research, kept so the recruiter can see the reasoning
  successDefinition: string;
  capabilities: string[];
  failureModes: string[];
  // What was missing from the brief and had to be assumed
  assumptions: string[];
  questions: ScreeningQuestion[];
  rubric: ScreeningRubric;
  generatedAt: string;
  generatedBy: 'recruiter' | 'agent';
};

export const SCREENING_QUESTION_SCORE_MIN = 0;
export const SCREENING_QUESTION_SCORE_MAX = 2;

export const DEFAULT_SCREENING_RUBRIC_SCALE =
  '0 = no evidence or wrong, 1 = partial or vague, 2 = specific with numbers, scope and outcome';

// A knockout question is worth more than a capability question by default, so
// a wrong logistics answer cannot be outvoted by a good story.
export const DEFAULT_SCREENING_QUESTION_WEIGHT: Record<
  ScreeningQuestionKind,
  number
> = {
  knockout: 3,
  capability: 2,
};

export const isScreeningPlanMode = (
  value: unknown,
): value is ScreeningPlanMode =>
  typeof value === 'string' &&
  (SCREENING_PLAN_MODES as readonly string[]).includes(value);

export const resolveScreeningPlanMode = (
  value: unknown,
): ScreeningPlanMode =>
  isScreeningPlanMode(value) ? value : DEFAULT_SCREENING_PLAN_MODE;

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const readString = (value: unknown): string =>
  typeof value === 'string' ? value.trim() : '';

const readStringList = (value: unknown): string[] =>
  Array.isArray(value)
    ? value
        .map(readString)
        .filter((item) => item.length > 0)
    : [];

const readWeight = (value: unknown, kind: ScreeningQuestionKind): number => {
  const weight = typeof value === 'number' ? value : Number(value);

  if (!Number.isFinite(weight)) {
    return DEFAULT_SCREENING_QUESTION_WEIGHT[kind];
  }

  return Math.min(3, Math.max(1, Math.round(weight)));
};

const parseQuestion = (value: unknown): ScreeningQuestion | null => {
  if (!isRecord(value)) {
    return null;
  }

  const text = readString(value.text);
  const id = readString(value.id) || questionTextToKey(text);

  if (!text || !id) {
    return null;
  }

  const kind: ScreeningQuestionKind =
    value.kind === 'knockout' ? 'knockout' : 'capability';

  return {
    id,
    kind,
    text,
    tests: readString(value.tests),
    strongAnswer: readString(value.strongAnswer),
    redFlags: readStringList(value.redFlags),
    weight: readWeight(value.weight, kind),
    disqualifyingAnswer: readString(value.disqualifyingAnswer) || null,
  };
};

const parseRubric = (value: unknown): ScreeningRubric => {
  const record = isRecord(value) ? value : {};
  const passScore = Number(record.passScore);

  return {
    scale: readString(record.scale) || DEFAULT_SCREENING_RUBRIC_SCALE,
    passScore: Number.isFinite(passScore) && passScore > 0 ? passScore : 0,
    disqualifiers: readStringList(record.disqualifiers),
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

  return {
    v: 1,
    mode: resolveScreeningPlanMode(value.mode),
    successDefinition: readString(value.successDefinition),
    capabilities: readStringList(value.capabilities),
    failureModes: readStringList(value.failureModes),
    assumptions: readStringList(value.assumptions),
    questions,
    rubric: parseRubric(value.rubric),
    generatedAt: readString(value.generatedAt) || new Date(0).toISOString(),
    generatedBy: value.generatedBy === 'recruiter' ? 'recruiter' : 'agent',
  };
};

// The plan's questions as the flat text list the chat already stores
export const screeningPlanToChatQuestions = (plan: ScreeningPlan): string[] =>
  plan.questions.map((question) => question.text);

// The most a candidate can score, so the UI can show "12 of 18"
export const computeScreeningMaxScore = (plan: ScreeningPlan): number =>
  plan.questions.reduce(
    (total, question) => total + question.weight * SCREENING_QUESTION_SCORE_MAX,
    0,
  );

export type ScreeningAnswerScore = {
  questionId: string;
  // 0–2, or null when the question was not answered
  score: number | null;
  answer?: string | null;
};

export type ScreeningOutcome = 'pass' | 'fail' | 'incomplete';

export type ScreeningResult = {
  total: number;
  maxScore: number;
  passScore: number;
  outcome: ScreeningOutcome;
  // Knockout questions whose answer matched the disqualifying answer
  disqualifiedBy: string[];
  // Questions with no score yet
  unanswered: string[];
};

const normalizeForMatch = (value: string): string =>
  value.trim().toLowerCase().replace(/\s+/g, ' ');

// A disqualifier is a short phrase ("won't relocate", "3 months notice"); the
// answer is free text, so a containment check either way is the honest test.
const matchesDisqualifier = (answer: string, disqualifier: string): boolean => {
  const normalizedAnswer = normalizeForMatch(answer);
  const normalizedDisqualifier = normalizeForMatch(disqualifier);

  if (!normalizedAnswer || !normalizedDisqualifier) {
    return false;
  }

  return (
    normalizedAnswer.includes(normalizedDisqualifier) ||
    normalizedDisqualifier.includes(normalizedAnswer)
  );
};

// Scores the answers against the plan. A disqualifying knockout answer fails
// the candidate whatever the total; a total below passScore fails; anything
// still unanswered is incomplete rather than a fail, so the chat can carry on.
export const scoreScreeningAnswers = ({
  plan,
  answers,
}: {
  plan: ScreeningPlan;
  answers: ScreeningAnswerScore[];
}): ScreeningResult => {
  const byQuestionId = new Map(
    answers.map((answer) => [answer.questionId, answer]),
  );
  const disqualifiedBy: string[] = [];
  const unanswered: string[] = [];
  let total = 0;

  for (const question of plan.questions) {
    const answer = byQuestionId.get(question.id);
    const score = answer?.score ?? null;

    if (score === null) {
      unanswered.push(question.id);
    } else {
      total +=
        Math.min(
          SCREENING_QUESTION_SCORE_MAX,
          Math.max(SCREENING_QUESTION_SCORE_MIN, score),
        ) * question.weight;
    }

    const disqualifyingAnswer = question.disqualifyingAnswer?.trim();
    const answerText = answer?.answer?.trim();

    if (
      disqualifyingAnswer &&
      answerText &&
      matchesDisqualifier(answerText, disqualifyingAnswer)
    ) {
      disqualifiedBy.push(question.id);
    }
  }

  const maxScore = computeScreeningMaxScore(plan);
  const outcome: ScreeningOutcome =
    disqualifiedBy.length > 0
      ? 'fail'
      : unanswered.length > 0
        ? 'incomplete'
        : total >= plan.rubric.passScore
          ? 'pass'
          : 'fail';

  return {
    total,
    maxScore,
    passScore: plan.rubric.passScore,
    outcome,
    disqualifiedBy,
    unanswered,
  };
};

// The plan as prompt text for the candidate lane. Only the questions still to
// ask are listed, so a resumed chat does not restart the list.
export const buildScreeningPlanPrompt = ({
  plan,
  answeredQuestionIds = [],
}: {
  plan: ScreeningPlan;
  answeredQuestionIds?: string[];
}): string => {
  const answered = new Set(answeredQuestionIds);
  const remaining = plan.questions.filter(
    (question) => !answered.has(question.id),
  );

  if (remaining.length === 0) {
    return 'All screening questions are answered. Do not ask them again.';
  }

  const lines = remaining.map((question, index) => {
    const parts = [
      `${index + 1}. [${question.kind}] ${question.text}`,
      `   Tests: ${question.tests || 'fit for the role'}`,
      `   Strong answer: ${question.strongAnswer || 'specific, with numbers and scope'}`,
    ];

    if (question.redFlags.length > 0) {
      parts.push(`   Red flags: ${question.redFlags.join('; ')}`);
    }

    if (question.disqualifyingAnswer) {
      parts.push(
        `   Disqualifying answer: ${question.disqualifyingAnswer} — stop the screening and tell the recruiter.`,
      );
    }

    return parts.join('\n');
  });

  return [
    'Screening questions, most important first. Ask one per message, in 1–3 short lines, and wait for the answer before the next.',
    ...lines,
    `Score each answer 0–2 (${plan.rubric.scale}) and record it with record_screening_answer.`,
    `A total of ${plan.rubric.passScore} or more moves the candidate to a call.`,
    plan.rubric.disqualifiers.length > 0
      ? `Disqualifying answers whatever the score: ${plan.rubric.disqualifiers.join('; ')}.`
      : '',
  ]
    .filter((line) => line.length > 0)
    .join('\n');
};

// The prompt that writes the plan. The research step comes first so the
// questions are derived from what predicts success, not from a template.
export const buildScreeningPlanGenerationPrompt = ({
  position,
  companyName,
  companyContext,
  reportingTo,
  reportingFunctions,
  teamSize,
  location,
  ctcRange,
  maxNotice,
  mustHaves,
  dealBreakers,
  cvSummary,
  baseQuestions,
  mode,
}: {
  position: string;
  companyName?: string | null;
  companyContext?: string | null;
  reportingTo?: string | null;
  reportingFunctions?: string | null;
  teamSize?: string | null;
  location?: string | null;
  ctcRange?: string | null;
  maxNotice?: string | null;
  mustHaves?: string | null;
  dealBreakers?: string | null;
  cvSummary?: string | null;
  // The project's questions, when a per_candidate plan personalises them
  baseQuestions?: string[];
  mode: ScreeningPlanMode;
}): string => {
  const context = [
    `Position: ${position}`,
    companyName ? `Company: ${companyName}` : null,
    companyContext ? `Company context: ${companyContext}` : null,
    reportingTo ? `Reports to: ${reportingTo}` : null,
    reportingFunctions ? `Functions reporting in: ${reportingFunctions}` : null,
    teamSize ? `Team size managed: ${teamSize}` : null,
    location ? `Location / relocation: ${location}` : null,
    ctcRange ? `Budget range (CTC): ${ctcRange}` : null,
    maxNotice ? `Notice period acceptable: ${maxNotice}` : null,
    mustHaves ? `Must-haves: ${mustHaves}` : null,
    dealBreakers ? `Deal-breakers: ${dealBreakers}` : null,
    cvSummary ? `Candidate CV summary: ${cvSummary}` : null,
  ]
    .filter((line): line is string => line !== null)
    .join('\n');

  return [
    'You are an experienced recruiter screening shortlisted candidates over WhatsApp. Every candidate has already passed a CV review. Your job is to decide, objectively and quickly, whether a candidate deserves a detailed 45–60 minute call with the hiring manager.',
    '',
    '## Role context',
    context,
    '',
    '## Step 1: Research',
    'Before writing any questions, work out:',
    '1. What success looks like in this role in the first 6–12 months, given the company, its industry and the reporting structure.',
    '2. The 3–5 capabilities that most predict that success.',
    '3. Where candidates for this kind of role usually fail: wrong scale, wrong industry, title inflation, unwilling to relocate, compensation mismatch.',
    '',
    '## Step 2: Write the screening questions',
    'Write 6–8 questions, most important first, in two groups:',
    '- Knockout questions (2–3): logistics and fit, such as current CTC and expectations, notice period, willingness to relocate, and the must-haves. Ask these first so nobody wastes time.',
    '- Capability questions (4–5): each one tests one of the capabilities from Step 1. Ask for specific evidence, such as numbers, team size, scope and outcomes, not opinions. Where it helps, refer to something on the candidate\'s CV.',
    '',
    '## WhatsApp rules',
    '- Ask one question per message, in 1–3 short lines.',
    '- Keep the tone conversational and respectful. These are often senior people, so no interrogation.',
    '- Questions must be answerable by text in under two minutes. No "walk me through your career."',
    '- Make it hard to bluff. Prefer "How many people reported to you, and what was the plant\'s output?" over "Do you have leadership experience?"',
    '',
    '## Constraints',
    '- Do not ask anything already clearly answered by the CV. Confirm it in one line if it needs checking.',
    '- Do not ask about age, marital status, religion, caste, health or family plans.',
    '- If information is missing that would change the questions, list your assumptions.',
    '- Read the CV as a busy recruiter, not an auditor: it is a human-written sales document, not a verified record. Infer obvious intent, do not reconcile clerical noise, and ask only what could change your decision.',
    '',
    '## Scoring',
    'For each question give what it tests, what a strong answer looks like, red flags, and a weight from 1 to 3. For knockout questions also give the single answer that disqualifies the candidate whatever their score.',
    'Then give a rubric: how to score each answer from 0 to 2, the total score needed to move a candidate to a call, and which answers disqualify a candidate whatever their score.',
    '',
    `The plan mode is "${mode}". ${
      mode === 'per_candidate'
        ? 'Personalise the questions to the CV summary above.'
        : 'Write questions that work for any candidate on this role.'
    }`,
    baseQuestions && baseQuestions.length > 0
      ? `The role's existing questions, to personalise rather than replace:\n${baseQuestions.map((question) => `- ${question}`).join('\n')}`
      : '',
  ]
    .filter((line) => line.length > 0)
    .join('\n');
};
