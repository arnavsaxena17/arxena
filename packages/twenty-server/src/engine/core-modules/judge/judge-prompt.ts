import { toFitmentPercent } from 'twenty-shared/arx';

import { type FilterFieldSpec } from 'src/engine/core-modules/judge/ai-filter-engine/ai-filter-contract';
import {
  FITMENT_OUTCOME_KEY,
  FITMENT_REASON_KEY,
  FITMENT_SCORE_KEY,
  FITMENT_STAGE_KEY,
} from 'src/engine/core-modules/judge/fitment-keys.util';
import {
  describeFitment,
  scoreFitment,
  toFitmentVerdict,
  type FitmentCriterion,
  type FitmentResult,
  type FitmentStage,
} from 'src/engine/core-modules/judge/fitment-score.util';

export {
  FITMENT_OUTCOME_KEY,
  FITMENT_REASON_KEY,
  FITMENT_SCORE_KEY,
  FITMENT_STAGE_KEY,
} from 'src/engine/core-modules/judge/fitment-keys.util';
// Optional model field: a line naming the evidence. Not a column.
export const FITMENT_EVIDENCE_KEY = 'evidence';

const VERDICT_VALUES = ['pass', 'fail', 'unknown'];

export type FitmentSetup = {
  stage: FitmentStage;
  criteria: FitmentCriterion[];
  // Fixed when the column is previewed, so a run uses the bar the user saw
  threshold: number;
};

const valuesOf = (criterion: FitmentCriterion): string[] =>
  criterion.values ?? VERDICT_VALUES;

// What the model is asked, one verdict field per criterion
export const buildFitmentModelFields = (
  criteria: FitmentCriterion[],
): FilterFieldSpec[] => [
  ...criteria.map(
    (criterion): FilterFieldSpec => ({
      name: criterion.key,
      type: 'enum',
      enumValues: valuesOf(criterion),
      description:
        criterion.values === undefined
          ? `${criterion.description}. pass if it clearly holds, fail if it clearly does not, unknown if the fields shown cannot tell.`
          : `${criterion.description}. One of: ${valuesOf(criterion).join(', ')}.`,
    }),
  ),
  {
    name: FITMENT_EVIDENCE_KEY,
    type: 'text',
    optional: true,
    description: 'One line naming the evidence behind the verdicts',
  },
];

// What the table shows: the verdicts the model gave, then the score, outcome
// and reason that code computes from them
export const buildFitmentColumnFields = (
  criteria: FitmentCriterion[],
): FilterFieldSpec[] => [
  {
    name: FITMENT_OUTCOME_KEY,
    type: 'enum',
    enumValues: VERDICT_VALUES,
    description: 'pass, fail, or unknown (needs the full profile)',
  },
  {
    name: FITMENT_SCORE_KEY,
    type: 'integer',
    description: 'Fitment score, 0 to 100',
  },
  {
    name: FITMENT_REASON_KEY,
    type: 'text',
    description: 'Why the row passed, failed or is unknown',
  },
  ...criteria.map(
    (criterion): FilterFieldSpec => ({
      name: criterion.key,
      type: 'enum',
      enumValues: valuesOf(criterion),
      description: criterion.description,
    }),
  ),
];

// Only a snapshot gets the benefit of the doubt. Every later stage holds the
// full evidence, so an unknown must-have there is a fail, not a fetch.
const STAGE_TEXT: Record<FitmentStage, string> = {
  snapshot:
    'You are shown a snapshot: a partial profile with only the fields a search previews. Skills, full job history, education and the about text are usually missing. A criterion these fields cannot answer is unknown, never fail. But when the fields shown clearly show the person is NOT the role (a different function, a different level), answer fail — do not hide a clear mismatch behind unknown.',
  profile:
    'You are shown the full profile. Answer unknown only when even the full profile does not say. When the profile clearly shows a different function or level, answer fail.',
  cv: "You are shown the candidate's CV. Answer unknown only when even the CV does not say. When the CV clearly shows a different function or level, answer fail.",
  conversation:
    'You are shown the chat conversation with the candidate. Answer unknown only when the conversation does not say. When the conversation clearly shows a different function or level, answer fail.',
  client_feedback:
    "You are shown the client's feedback on the candidate. Answer unknown only when the feedback does not say. When the feedback clearly shows a different function or level, answer fail.",
};

export const buildFitmentPrompt = ({
  stage,
  criteria,
  request,
}: {
  stage: FitmentStage;
  criteria: FitmentCriterion[];
  request?: string;
}): string =>
  [
    request !== undefined && request.trim() !== ''
      ? `The user is looking for: ${request.trim()}`
      : null,
    STAGE_TEXT[stage],
    'Score every criterion on its own as pass, fail or unknown:',
    ...criteria.map(
      (criterion) =>
        `- ${criterion.key} (${criterion.mustHave ? 'must-have' : 'nice-to-have'}): ${criterion.description}${
          criterion.values === undefined
            ? ''
            : ` Answer with one of: ${valuesOf(criterion).join(', ')}.`
        }`,
    ),
    'A title, company or place the person used to hold is not current. Weigh scope as well as the label: the same title means different seniority in different industries and regions. Never turn unknown into fail — but a clear mismatch is a fail, not unknown and a different function is a fail even when the title shares a word.',
  ]
    .filter((line): line is string => line !== null)
    .join('\n');

// The columns for one answered row: the model's verdicts plus the computed
// score, outcome and reason. The score, not the model, decides the outcome.
export const computeFitmentColumns = ({
  answers,
  setup,
}: {
  answers: Record<string, unknown>;
  setup: FitmentSetup;
}): { values: Record<string, string | number>; result: FitmentResult } => {
  const verdicts = Object.fromEntries(
    setup.criteria.map((criterion) => [
      criterion.key,
      toFitmentVerdict(criterion, answers[criterion.key]),
    ]),
  );
  const result = scoreFitment({
    criteria: setup.criteria,
    verdicts,
    stage: setup.stage,
    threshold: setup.threshold,
  });
  const evidence =
    typeof answers[FITMENT_EVIDENCE_KEY] === 'string'
      ? answers[FITMENT_EVIDENCE_KEY].trim()
      : '';
  const description = describeFitment(result, setup.criteria);

  return {
    result,
    values: {
      [FITMENT_OUTCOME_KEY]: result.outcome,
      [FITMENT_SCORE_KEY]: toFitmentPercent(result.score),
      [FITMENT_REASON_KEY]:
        evidence === '' ? description : `${description}. ${evidence}`,
      [FITMENT_STAGE_KEY]: setup.stage,
    },
  };
};
