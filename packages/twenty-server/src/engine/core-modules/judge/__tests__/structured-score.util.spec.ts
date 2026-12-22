import {
  gateConstraint,
  scoreRange,
  scoreStructuredParts,
  scoreTiers,
} from 'src/engine/core-modules/judge/structured-score.util';
import { extractScoringInputs } from 'src/engine/core-modules/judge/scoring-inputs.util';

describe('scoreRange', () => {
  const range = { min: 15, idealMin: 20, idealMax: 28, max: 35 };

  it('should give full marks inside the ideal band', () => {
    expect(scoreRange(22, range)).toBe(1);
  });

  it('should fall to half at a hard limit', () => {
    expect(scoreRange(15, range)).toBe(0.5);
    expect(scoreRange(35, range)).toBe(0.5);
    expect(scoreRange(17.5, range)).toBeCloseTo(0.75);
  });

  it('should score 0.1 past a hard limit', () => {
    expect(scoreRange(12, range)).toBe(0.1);
    expect(scoreRange(40, range)).toBe(0.1);
  });
});

describe('scoreTiers', () => {
  const tiers = {
    direct: ['rajasthan', 'gujarat'],
    adjacent: ['madhya pradesh'],
    notRelevant: ['kerala'],
  };

  it('should rank where they are over where they would move', () => {
    expect(
      scoreTiers(tiers, {
        locations: ['Jaipur, Rajasthan'],
        preferredLocations: [],
      }),
    ).toBe(1);
    expect(
      scoreTiers(tiers, {
        locations: ['Pune'],
        preferredLocations: ['Gujarat'],
      }),
    ).toBe(0.8);
    expect(
      scoreTiers(tiers, {
        locations: ['Indore, Madhya Pradesh'],
        preferredLocations: [],
      }),
    ).toBe(0.6);
    expect(
      scoreTiers(tiers, {
        locations: ['Kochi, Kerala'],
        preferredLocations: [],
      }),
    ).toBe(0.1);
    expect(
      scoreTiers(tiers, { locations: [], preferredLocations: [] }),
    ).toBeUndefined();
  });
});

describe('gateConstraint', () => {
  const constraint = {
    field: 'experience_years' as const,
    range: { min: 15 },
  };

  it('should fail a known value outside the hard limits and wait on a missing one', () => {
    expect(
      gateConstraint(constraint, {
        experienceYears: 12,
        locations: [],
        preferredLocations: [],
      }),
    ).toBe('fail');
    expect(
      gateConstraint(constraint, {
        experienceYears: 18,
        locations: [],
        preferredLocations: [],
      }),
    ).toBe('pass');
    expect(
      gateConstraint(constraint, { locations: [], preferredLocations: [] }),
    ).toBe('unknown');
  });
});

describe('extractScoringInputs', () => {
  it('should read the Naukri transformer fields', () => {
    const inputs = extractScoringInputs(
      {
        inferredYearsExperience: 22.5,
        inferredSalary: 4500000,
        noticePeriod: '2 Months',
        lastActive: '2026-12-12',
        locationName: 'Jaipur',
        preferredLocations: 'Ahmedabad, Vadodara',
      },
      { now: new Date('2026-12-22T00:00:00Z') },
    );

    expect(inputs).toEqual({
      experienceYears: 22.5,
      currentPayLakh: 45,
      noticeDays: 60,
      lastActiveDays: 10,
      locations: ['Jaipur'],
      preferredLocations: ['Ahmedabad', 'Vadodara'],
    });
  });

  it('should treat a zero salary as missing and parse short notice', () => {
    const inputs = extractScoringInputs({
      inferredSalary: 0,
      noticePeriod: '15 Days or less',
    });

    expect(inputs.currentPayLakh).toBeUndefined();
    expect(inputs.noticeDays).toBe(15);
  });

  it('should score a missing value neutrally and flag it', () => {
    const [part] = scoreStructuredParts(
      [
        {
          key: 'soft_0_notice_period',
          constraint: {
            field: 'notice_period',
            range: { idealMax: 30, max: 90 },
          },
          weight: 10,
        },
      ],
      { locations: [], preferredLocations: [] },
    );

    expect(part).toMatchObject({ value: 0.5, missing: true, label: 'Notice' });
  });
});
