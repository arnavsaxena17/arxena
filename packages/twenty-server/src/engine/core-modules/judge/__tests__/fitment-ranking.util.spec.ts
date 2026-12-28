import { type SourcingScoring } from 'twenty-shared/arx';

import {
  buildScoreModelFields,
  rankFitment,
  subscoresFromAnswers,
} from 'src/engine/core-modules/judge/fitment-ranking.util';
import { type FitmentResult } from 'src/engine/core-modules/judge/fitment-score.util';

const anchors = { high: 'strong', mid: 'ordinary', low: 'weak' };

const SCORING: SourcingScoring = {
  dimensions: [
    { key: 'ward_experience', weight: 40, anchors },
    { key: 'deal_size', weight: 30, anchors },
    { key: 'portfolio', weight: 30, anchors },
  ],
};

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
  it('should place every pass in the pass band, ordered by grades', () => {
    const strong = rankFitment({
      result: result('pass'),
      subscores: { ward_experience: 5, deal_size: 5, portfolio: 4 },
      scoring: SCORING,
    });
    const weak = rankFitment({
      result: result('pass'),
      subscores: { ward_experience: 2, deal_size: 3, portfolio: 2 },
      scoring: SCORING,
    });

    expect(strong.score).toBeGreaterThan(weak.score);
    expect(weak.score).toBeGreaterThanOrEqual(0.6);
    expect(strong.score).toBeLessThanOrEqual(1);
    expect(strong.breakdown).toBe(
      'Ward experience 5/5 · Deal size 5/5 · Portfolio 4/5',
    );
  });

  it('should keep undecided rows between the fail and pass bands', () => {
    const rank = rankFitment({
      result: result('unknown'),
      subscores: { ward_experience: 5, deal_size: 5, portfolio: 5 },
      scoring: SCORING,
    });

    expect(rank.score).toBeGreaterThanOrEqual(0.4);
    expect(rank.score).toBeLessThanOrEqual(0.59);
  });

  it('should keep a fail below 0.4 by the share of criteria it met', () => {
    const rank = rankFitment({
      result: result('fail', 0.5),
      subscores: { ward_experience: 5 },
      scoring: SCORING,
    });

    expect(rank.score).toBeCloseTo(0.195);
    expect(rank.breakdown).toBe('Not scored');
  });
});

describe('subscoresFromAnswers', () => {
  it('should keep only valid 1-5 grades', () => {
    expect(
      subscoresFromAnswers(
        { score_ward_experience: 4, score_deal_size: '5', score_portfolio: 9 },
        SCORING,
      ),
    ).toEqual({ ward_experience: 4, deal_size: 5 });
  });

  it('should ask for optional grades and a longer reason', () => {
    const fields = buildScoreModelFields(SCORING);

    expect(fields.map((field) => field.name)).toEqual([
      'score_ward_experience',
      'score_deal_size',
      'score_portfolio',
      'score_reason',
    ]);
    expect(fields.every((field) => field.optional === true)).toBe(true);
  });

  it('should rank on a dimension the agent named and show it in the breakdown', () => {
    const scoring = {
      dimensions: [
        ...SCORING.dimensions,
        {
          key: 'relocation_likelihood',
          weight: 60,
          anchors: { high: 'said yes', mid: 'open', low: 'said no' },
        },
      ],
    };
    const rankOf = (grade: number) =>
      rankFitment({
        result: result('pass'),
        subscores: subscoresFromAnswers(
          { score_ward_experience: 3, score_relocation_likelihood: grade },
          scoring,
        ),
        scoring,
      });

    expect(rankOf(5).score).toBeGreaterThan(rankOf(1).score);
    expect(rankOf(5).breakdown).toBe(
      'Ward experience 3/5 · Relocation likelihood 5/5',
    );
  });
});
