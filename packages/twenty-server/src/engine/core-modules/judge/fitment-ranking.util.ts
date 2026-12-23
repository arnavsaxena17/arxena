import {
  SOURCING_SCORE_BANDS,
  type SourcingScoring,
  type SourcingScoringDimensionKey,
} from 'twenty-shared/arx';

import { type FilterFieldSpec } from 'src/engine/core-modules/judge/ai-filter-engine/ai-filter-contract';
import { type FitmentResult } from 'src/engine/core-modules/judge/fitment-score.util';
import { type StructuredPart } from 'src/engine/core-modules/judge/structured-score.util';

// Must-haves decide who passes; they cannot rank the people who do, since
// everyone who meets them all would score the same. The ranking is a weighted
// mix of the dimensions the model grades 1 to 5 (role level, industry,
// scale, credibility, employers, trajectory, stability, education) and the
// structured fields code scores against the mandate's ranges (years, pay, notice, last active, location). Code, not the
// model, adds them up and places the total in the band of the outcome.

const MAX_GRADE = 5;

export const SCORE_REASON_KEY = 'score_reason';
export const NOT_SCORED = 'Not scored';

const DIMENSION_LABELS: Record<SourcingScoringDimensionKey, string> = {
  role_level: 'Role',
  industry_closeness: 'Industry',
  scale: 'Scale',
  level_credibility: 'Credibility',
  employer_calibre: 'Employers',
  career_trajectory: 'Trajectory',
  career_stability: 'Stability',
  education_tier: 'Education',
};

export const scoreFieldOf = (key: SourcingScoringDimensionKey): string =>
  `score_${key}`;

// Asked after the verdicts, so the model grades with them already written
export const buildScorePrompt = (scoring: SourcingScoring): string =>
  [
    `Then, only for a person who fails no must-have, grade each of these 1 to ${MAX_GRADE} from what is shown. Use the whole range: ${MAX_GRADE} is rare and 3 is ordinary; give 3 when a grade cannot be told. Grade the person against the mandate, never against the others in this batch. Leave every grade empty for a person who fails a must-have.`,
    ...scoring.dimensions.map(
      (dimension) =>
        `- ${scoreFieldOf(dimension.key)}: ${MAX_GRADE} = ${dimension.anchors.high}; 3 = ${dimension.anchors.mid}; 1 = ${dimension.anchors.low}.`,
    ),
    `Then write ${SCORE_REASON_KEY}: the one or two facts that set those grades.`,
  ].join('\n');

export const buildScoreModelFields = (
  scoring: SourcingScoring,
): FilterFieldSpec[] => [
  ...scoring.dimensions.map(
    (dimension): FilterFieldSpec => ({
      name: scoreFieldOf(dimension.key),
      type: 'integer',
      optional: true,
      description: `1 to ${MAX_GRADE}. ${MAX_GRADE} = ${dimension.anchors.high}; 1 = ${dimension.anchors.low}`,
    }),
  ),
  {
    name: SCORE_REASON_KEY,
    type: 'text',
    optional: true,
    maxWords: 35,
    description: 'Why those grades: the one or two facts that set them',
  },
];

const gradeOf = (value: unknown): number | undefined => {
  const grade = typeof value === 'string' ? Number(value) : value;

  return typeof grade === 'number' &&
    Number.isFinite(grade) &&
    grade >= 1 &&
    grade <= MAX_GRADE
    ? Math.round(grade)
    : undefined;
};

// The model's grades, kept on the row so a change to the weights or the
// structured ranges re-ranks without asking the model again
export const subscoresFromAnswers = (
  answers: Record<string, unknown>,
  scoring: SourcingScoring,
): Record<string, number> =>
  Object.fromEntries(
    scoring.dimensions.flatMap((dimension) => {
      const grade = gradeOf(answers[scoreFieldOf(dimension.key)]);

      return grade === undefined ? [] : [[dimension.key, grade]];
    }),
  );

export const parseSubscores = (value: unknown): Record<string, number> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)
    ? Object.fromEntries(
        Object.entries(value as Record<string, unknown>).flatMap(
          ([key, grade]) => {
            const parsed = gradeOf(grade);

            return parsed === undefined ? [] : [[key, parsed]];
          },
        ),
      )
    : {};

const placeInBand = (
  outcome: FitmentResult['outcome'],
  strength: number,
): number => {
  const band = SOURCING_SCORE_BANDS[outcome];
  const clamped = Math.min(1, Math.max(0, strength));

  return (band.min + (band.max - band.min) * clamped) / 100;
};

export type FitmentRank = {
  // 0..1, inside the outcome's band
  score: number;
  breakdown: string;
  subscores: Record<string, number>;
};

export const rankFitment = ({
  result,
  subscores,
  structured,
  scoring,
}: {
  result: FitmentResult;
  subscores: Record<string, number>;
  structured: StructuredPart[];
  scoring: SourcingScoring;
}): FitmentRank => {
  // A fail is never ranked against the passes: it stays in its band by the
  // share of the criteria it met
  if (result.outcome === 'fail') {
    return {
      score: placeInBand('fail', result.score),
      breakdown: NOT_SCORED,
      subscores: {},
    };
  }

  const semantic = scoring.dimensions.flatMap((dimension) => {
    const grade = subscores[dimension.key];

    return grade === undefined
      ? []
      : [
          {
            label: DIMENSION_LABELS[dimension.key],
            weight: dimension.weight,
            value: (grade - 1) / (MAX_GRADE - 1),
            text: `${DIMENSION_LABELS[dimension.key]} ${grade}/${MAX_GRADE}`,
          },
        ];
  });
  const parts = [
    ...semantic,
    ...structured.map((part) => ({
      label: part.label,
      weight: part.weight,
      value: part.value,
      text: part.missing
        ? `${part.label} ?`
        : `${part.label} ${part.note}`.trim(),
    })),
  ];
  const weight = parts.reduce((sum, part) => sum + part.weight, 0);

  if (semantic.length === 0 && structured.every((part) => part.missing)) {
    return {
      score: placeInBand(result.outcome, 0),
      breakdown: NOT_SCORED,
      subscores,
    };
  }

  const strength =
    weight > 0
      ? parts.reduce((sum, part) => sum + part.weight * part.value, 0) / weight
      : 0;

  return {
    score: placeInBand(result.outcome, strength),
    breakdown: parts.map((part) => part.text).join(' · '),
    subscores,
  };
};
