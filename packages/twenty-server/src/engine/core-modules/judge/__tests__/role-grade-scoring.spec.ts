import {
  mergeSourcingScoring,
  parseSourcingScoring,
  toSourcingRoleGrade,
} from 'twenty-shared/arx';

import { withRoleBudget } from 'src/engine/core-modules/judge/sourcing-judge.service';

const weightOf = (
  scoring: ReturnType<typeof mergeSourcingScoring>,
  key: string,
): number | undefined =>
  scoring.dimensions.find((dimension) => dimension.key === key)?.weight;

describe('role grade scoring', () => {
  it('should map title taxonomy std_grade onto a role grade', () => {
    expect(toSourcingRoleGrade('CEO')).toBe('leadership');
    expect(toSourcingRoleGrade('senior')).toBe('leadership');
    expect(toSourcingRoleGrade('mid')).toBe('mid');
    expect(toSourcingRoleGrade('intern')).toBe('entry');
    expect(toSourcingRoleGrade('unknown')).toBeUndefined();
  });

  it('should weigh stability for leadership and education for entry', () => {
    const leadership = mergeSourcingScoring({
      grade: 'leadership',
      dimensions: [],
    });
    const entry = mergeSourcingScoring({ grade: 'entry', dimensions: [] });

    expect(leadership.dimensions).toHaveLength(8);
    expect(weightOf(leadership, 'career_stability')).toBeGreaterThan(
      weightOf(entry, 'career_stability') ?? 0,
    );
    expect(weightOf(entry, 'education_tier')).toBeGreaterThan(
      weightOf(leadership, 'education_tier') ?? 0,
    );
  });

  it('should keep the mandate overrides and drop a dimension weighted 0', () => {
    const scoring = parseSourcingScoring({
      grade: 'senior',
      dimensions: [
        { key: 'role_level', weight: 40 },
        { key: 'career_stability', weight: 0 },
      ],
    });
    const merged = mergeSourcingScoring(scoring);

    expect(merged.grade).toBe('leadership');
    expect(weightOf(merged, 'role_level')).toBe(40);
    expect(weightOf(merged, 'career_stability')).toBeUndefined();
    expect(weightOf(merged, 'education_tier')).toBe(5);
  });

  it('should fill in new dimensions for a mandate written with the old three', () => {
    const merged = mergeSourcingScoring(
      parseSourcingScoring({
        dimensions: [{ key: 'scale', weight: 20 }],
      }),
    );

    expect(merged.grade).toBe('mid');
    expect(merged.dimensions).toHaveLength(8);
  });

  it('should keep the function root and fall back to the default anchors', () => {
    const merged = mergeSourcingScoring(
      parseSourcingScoring({ grade: 'mid', functionRoot: 'Sales' }),
    );

    expect(merged.functionRoot).toBe('sales');
    expect(
      merged.dimensions.find((dimension) => dimension.key === 'scale')?.anchors
        .high,
    ).toContain('large operation');
  });

  it('should tell level credibility the role budget', () => {
    const scoring = withRoleBudget(mergeSourcingScoring(undefined), {
      hard: [
        {
          field: 'experience_years',
          userWords: '8+ years',
          normalized: [],
          range: { min: 8 },
        },
      ],
      soft: [
        {
          field: 'salary',
          userWords: 'up to 35 L',
          normalized: [],
          range: { max: 35 },
        },
      ],
    });
    const credibility = scoring.dimensions.find(
      (dimension) => dimension.key === 'level_credibility',
    );

    expect(credibility?.anchors.mid).toContain(
      'this role: at least 8 years of experience, pay up to 35 lakh a year',
    );
  });
});
