import { DEFAULT_SOURCING_SCORING } from 'twenty-shared/arx';

import {
  buildScoreModelFields,
  rankFitment,
  subscoresFromAnswers,
} from 'src/engine/core-modules/judge/fitment-ranking.util';
import { type FitmentResult } from 'src/engine/core-modules/judge/fitment-score.util';

const result = (
  outcome: FitmentResult['outcome'],
  score = 1,
): FitmentResult => ({
  outcome,
  score,
  threshold: 0.5,
  failedMustHaves: [],
  unknownKeys: [],
});

describe('rankFitment', () => {
  it('should place every pass in the pass band, ordered by grades and structured fields', () => {
    const strong = rankFitment({
      result: result('pass'),
      subscores: { role_level: 5, industry_closeness: 5, scale: 4 },
      structured: [
        {
          key: 'e',
          label: 'Exp',
          weight: 10,
          value: 1,
          missing: false,
          note: '22 yrs',
        },
      ],
      scoring: DEFAULT_SOURCING_SCORING,
    });
    const weak = rankFitment({
      result: result('pass'),
      subscores: { role_level: 2, industry_closeness: 3, scale: 2 },
      structured: [
        {
          key: 'e',
          label: 'Exp',
          weight: 10,
          value: 0.5,
          missing: false,
          note: '16 yrs',
        },
      ],
      scoring: DEFAULT_SOURCING_SCORING,
    });

    expect(strong.score).toBeGreaterThan(weak.score);
    expect(weak.score).toBeGreaterThanOrEqual(0.6);
    expect(strong.score).toBeLessThanOrEqual(1);
    expect(strong.breakdown).toBe(
      'Role 5/5 · Industry 5/5 · Scale 4/5 · Exp 22 yrs',
    );
  });

  it('should keep undecided rows between the fail and pass bands', () => {
    const rank = rankFitment({
      result: result('unknown'),
      subscores: { role_level: 5, industry_closeness: 5, scale: 5 },
      structured: [],
      scoring: DEFAULT_SOURCING_SCORING,
    });

    expect(rank.score).toBeGreaterThanOrEqual(0.4);
    expect(rank.score).toBeLessThanOrEqual(0.59);
  });

  it('should keep a fail below 0.4 by the share of criteria it met', () => {
    const rank = rankFitment({
      result: result('fail', 0.5),
      subscores: { role_level: 5 },
      structured: [],
      scoring: DEFAULT_SOURCING_SCORING,
    });

    expect(rank.score).toBeCloseTo(0.195);
    expect(rank.breakdown).toBe('Not scored');
  });
});

describe('subscoresFromAnswers', () => {
  it('should keep only valid 1-5 grades', () => {
    expect(
      subscoresFromAnswers(
        { score_role_level: 4, score_industry_closeness: '5', score_scale: 9 },
        DEFAULT_SOURCING_SCORING,
      ),
    ).toEqual({ role_level: 4, industry_closeness: 5 });
  });

  it('should ask for optional grades and a longer reason', () => {
    const fields = buildScoreModelFields(DEFAULT_SOURCING_SCORING);

    expect(fields.map((field) => field.name)).toEqual([
      'score_role_level',
      'score_industry_closeness',
      'score_scale',
      'score_level_credibility',
      'score_employer_calibre',
      'score_career_trajectory',
      'score_career_stability',
      'score_education_tier',
      'score_reason',
    ]);
    expect(fields.every((field) => field.optional === true)).toBe(true);
  });
});
