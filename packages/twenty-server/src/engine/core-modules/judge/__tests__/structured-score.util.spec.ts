import {
  gateConstraint,
  scoreFreshness,
  scoreRange,
  scoreStructuredParts,
  scoreTiers,
} from 'src/engine/core-modules/judge/structured-score.util';
import { codeScoredPartsOf } from 'src/engine/core-modules/judge/sourcing-judge.service';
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

describe('freshness', () => {
  const now = new Date('2026-12-23T00:00:00Z');
  const freshness = {
    key: 'default_last_active',
    constraint: { field: 'last_active' as const },
    weight: 10,
  };

  it('should score more recent activity higher, in steps', () => {
    expect(scoreFreshness(3)).toBe(1);
    expect(scoreFreshness(15)).toBe(0.9);
    expect(scoreFreshness(60)).toBe(0.6);
    expect(scoreFreshness(400)).toBe(0.1);
    expect(scoreFreshness(2000)).toBe(0.05);
  });

  it('should use the fresher of last active and last modified', () => {
    const inputs = extractScoringInputs(
      { lastActive: '2026-06-01', profileUpdated: '13 Dec 2026' },
      { now },
    );
    const [part] = scoreStructuredParts([freshness], inputs);

    expect(inputs.lastActiveDays).toBe(10);
    expect(part).toMatchObject({ value: 0.9, missing: false, label: 'Active' });
  });

  it('should stay neutral when the row has no date', () => {
    const [part] = scoreStructuredParts(
      [freshness],
      extractScoringInputs({}, { now }),
    );

    expect(part).toMatchObject({ value: 0.5, missing: true });
  });

  it('should add freshness by default but not over a last_active rule', () => {
    const spec = { hard: [], soft: [], exclusions: [] };
    const keysOf = (parts: Array<{ key: string }>) =>
      parts.map(({ key }) => key);

    expect(keysOf(codeScoredPartsOf(spec as never, 'people').parts)).toContain(
      'default_last_active',
    );
    expect(
      keysOf(
        codeScoredPartsOf(
          {
            ...spec,
            soft: [
              {
                field: 'last_active',
                userWords: 'active in 30 days',
                normalized: [],
                range: { max: 30 },
              },
            ],
          } as never,
          'people',
        ).parts,
      ),
    ).not.toContain('default_last_active');
  });
});
