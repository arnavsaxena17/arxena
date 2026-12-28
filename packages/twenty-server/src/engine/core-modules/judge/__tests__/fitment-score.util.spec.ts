import {
  describeFitment,
  scoreFitment,
  type FitmentCriterion,
} from 'src/engine/core-modules/judge/fitment-score.util';

const criteria: FitmentCriterion[] = [
  {
    key: 'isPlantHead',
    description: 'heads a plant',
    mustHave: true,
    weight: 2,
  },
  {
    key: 'inChemicals',
    description: 'works in chemicals',
    mustHave: true,
    weight: 1,
  },
  {
    key: 'inIndia',
    description: 'is based in India',
    mustHave: false,
    weight: 1,
  },
];

const score = (
  verdicts: Record<string, string>,
  stage: 'snapshot' | 'profile',
) => scoreFitment({ criteria, verdicts, stage });

describe('scoreFitment', () => {
  it('should pass a row that clears every criterion', () => {
    const result = score(
      { isPlantHead: 'pass', inChemicals: 'pass', inIndia: 'pass' },
      'profile',
    );

    expect(result).toMatchObject({ score: 1, outcome: 'pass' });
  });

  it('should fail a row that fails a must-have, whatever its score', () => {
    const result = score(
      { isPlantHead: 'fail', inChemicals: 'pass', inIndia: 'pass' },
      'profile',
    );

    expect(result.outcome).toBe('fail');
    expect(result.failedMustHaves).toEqual(['isPlantHead']);
  });

  it('should let a failed nice-to-have lower the score without failing the row', () => {
    const result = score(
      { isPlantHead: 'pass', inChemicals: 'pass', inIndia: 'fail' },
      'profile',
    );

    expect(result.score).toBeCloseTo(0.75);
    expect(result.outcome).toBe('pass');
  });

  it('should pass a row that misses every nice-to-have', () => {
    const result = score(
      { isPlantHead: 'pass', inChemicals: 'pass', inIndia: 'fail' },
      'profile',
    );

    expect(result.outcome).toBe('pass');
  });

  describe('on a snapshot', () => {
    it('should send a row with an unknown criterion to the profile fetch', () => {
      const result = score(
        { isPlantHead: 'pass', inChemicals: 'unknown', inIndia: 'pass' },
        'snapshot',
      );

      expect(result.outcome).toBe('unknown');
      expect(result.unknownKeys).toEqual(['inChemicals']);
    });

    it('should score only what could be judged', () => {
      const result = score(
        { isPlantHead: 'pass', inChemicals: 'unknown', inIndia: 'unknown' },
        'snapshot',
      );

      expect(result.score).toBe(1);
    });

    it('should pass a row whose only unknowns are nice-to-haves it clears the bar without', () => {
      const result = score(
        { isPlantHead: 'pass', inChemicals: 'pass', inIndia: 'unknown' },
        'snapshot',
      );

      expect(result.outcome).toBe('pass');
    });

    it('should pass a fully judged row that clears the bar', () => {
      const result = score(
        { isPlantHead: 'pass', inChemicals: 'pass', inIndia: 'pass' },
        'snapshot',
      );

      expect(result.outcome).toBe('pass');
    });
  });

  describe('on the full profile', () => {
    it('should leave a row unknown when a must-have is not shown', () => {
      const result = score(
        { isPlantHead: 'pass', inChemicals: 'unknown', inIndia: 'pass' },
        'profile',
      );

      expect(result.outcome).toBe('unknown');
    });

    it('should count an unknown nice-to-have against the score', () => {
      const result = score(
        { isPlantHead: 'pass', inChemicals: 'pass', inIndia: 'unknown' },
        'profile',
      );

      expect(result.score).toBeCloseTo(0.75);
      expect(result.outcome).toBe('pass');
    });
  });

  it('should read a missing or invalid verdict as unknown, not fail', () => {
    const result = score(
      { isPlantHead: 'pass', inChemicals: 'maybe' },
      'snapshot',
    );

    expect(result.unknownKeys).toEqual(['inChemicals', 'inIndia']);
    expect(result.failedMustHaves).toEqual([]);
  });

  it('should not decide when there are no criteria', () => {
    expect(
      scoreFitment({
        criteria: [],
        verdicts: {},
        stage: 'profile',
      }).outcome,
    ).toBe('unknown');
  });
});

describe('describeFitment', () => {
  it("should name the failed must-have in the user's words", () => {
    const result = score(
      { isPlantHead: 'fail', inChemicals: 'pass', inIndia: 'pass' },
      'profile',
    );

    expect(describeFitment(result, criteria)).toContain('heads a plant');
  });

  it('should name the must-have that is not shown', () => {
    const result = score(
      { isPlantHead: 'pass', inChemicals: 'unknown', inIndia: 'pass' },
      'snapshot',
    );

    expect(describeFitment(result, criteria)).toContain(
      'Not shown: works in chemicals',
    );
  });
});
