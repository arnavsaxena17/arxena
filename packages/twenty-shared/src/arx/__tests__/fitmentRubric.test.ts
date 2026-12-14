import {
  isFitmentStage,
  isFitmentVerdict,
  normalizeFitmentScore,
  parseFitmentRubric,
  toFitmentPercent,
} from '../fitmentRubric';

describe('normalizeFitmentScore', () => {
  it('should read a legacy 0..1 score as a percentage', () => {
    expect(normalizeFitmentScore(0.62)).toBe(62);
    expect(normalizeFitmentScore(1)).toBe(100);
    expect(normalizeFitmentScore(0)).toBe(0);
  });

  it('should leave a 0..100 score alone', () => {
    expect(normalizeFitmentScore(62)).toBe(62);
    expect(normalizeFitmentScore(100)).toBe(100);
  });

  it('should read a numeric string', () => {
    expect(normalizeFitmentScore('81')).toBe(81);
  });

  it('should clamp out-of-range values', () => {
    expect(normalizeFitmentScore(140)).toBe(100);
    expect(normalizeFitmentScore(-5)).toBe(0);
  });

  it('should return undefined for a value that is not a number', () => {
    expect(normalizeFitmentScore(undefined)).toBeUndefined();
    expect(normalizeFitmentScore('')).toBeUndefined();
    expect(normalizeFitmentScore('high')).toBeUndefined();
  });
});

describe('toFitmentPercent', () => {
  it('should store a 0..1 result as a percentage', () => {
    expect(toFitmentPercent(0.75)).toBe(75);
    expect(toFitmentPercent(1)).toBe(100);
  });

  it('should round and clamp', () => {
    expect(toFitmentPercent(0.666)).toBe(67);
    expect(toFitmentPercent(1.4)).toBe(100);
  });
});

describe('isFitmentStage', () => {
  it('should accept every stage the judge can score', () => {
    expect(isFitmentStage('snapshot')).toBe(true);
    expect(isFitmentStage('cv')).toBe(true);
    expect(isFitmentStage('conversation')).toBe(true);
  });

  it('should reject anything else', () => {
    expect(isFitmentStage('offer')).toBe(false);
    expect(isFitmentStage(undefined)).toBe(false);
  });
});

describe('isFitmentVerdict', () => {
  it('should accept the three verdicts', () => {
    expect(isFitmentVerdict('pass')).toBe(true);
    expect(isFitmentVerdict('fail')).toBe(true);
    expect(isFitmentVerdict('unknown')).toBe(true);
  });

  it('should reject a screening-only outcome', () => {
    expect(isFitmentVerdict('incomplete')).toBe(false);
  });
});

describe('parseFitmentRubric', () => {
  const criterion = {
    key: 'isPlantHead',
    description: 'heads a plant',
    mustHave: true,
    weight: 2,
  };

  it('should read a rubric with criteria', () => {
    expect(
      parseFitmentRubric({
        criteria: [criterion],
        threshold: 0.7,
        updatedAt: '2026-01-01T00:00:00.000Z',
      }),
    ).toMatchObject({ threshold: 0.7, criteria: [criterion] });
  });

  it('should return null for a rubric with no usable criteria', () => {
    expect(parseFitmentRubric({ criteria: [] })).toBeNull();
    expect(parseFitmentRubric({ criteria: [{ key: 'x' }] })).toBeNull();
    expect(parseFitmentRubric(null)).toBeNull();
  });

  it('should default the threshold and the weight', () => {
    const parsed = parseFitmentRubric({
      criteria: [{ ...criterion, weight: 'heavy' }],
      threshold: 4,
    });

    expect(parsed?.threshold).toBe(0.5);
    expect(parsed?.criteria[0].weight).toBe(1);
  });

  it('should keep the answer values a criterion scores against', () => {
    const parsed = parseFitmentRubric({
      criteria: [
        {
          ...criterion,
          values: ['yes', 'no'],
          passValues: ['yes'],
          failValues: ['no'],
        },
      ],
    });

    expect(parsed?.criteria[0]).toMatchObject({
      values: ['yes', 'no'],
      passValues: ['yes'],
      failValues: ['no'],
    });
  });
});
