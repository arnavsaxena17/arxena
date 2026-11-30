import { buildSnapshotCriteriaFromSpec } from 'src/engine/core-modules/judge/sourcing-judge.service';
import { type SourcingSpec } from 'src/engine/core-modules/outreach-command/utils/sourcing-spec.util';

const spec: SourcingSpec = {
  hard: [{ field: 'title', userWords: 'CEO', normalized: ['ceo', 'md'] }],
  soft: [
    { field: 'industry', userWords: 'QSR', normalized: ['qsr'], weight: 2 },
  ],
  exclusions: [{ field: 'company', userWords: 'Zomato', normalized: [] }],
  normalized: { titles: [], industries: [] },
  target: { count: 50 },
  coverage: 'best_effort',
};

describe('buildSnapshotCriteriaFromSpec', () => {
  it('should make hard constraints and exclusions must-haves and soft ones weighted', () => {
    const criteria = buildSnapshotCriteriaFromSpec(spec, 'people');

    expect(criteria.map((criterion) => criterion.key)).toEqual([
      'hard_0_title',
      'soft_0_industry',
      'exclude_0_company',
    ]);
    expect(criteria.map((criterion) => criterion.mustHave)).toEqual([
      true,
      false,
      true,
    ]);
    expect(criteria[1].weight).toBe(2);
  });

  it('should list expansions and add the generic title rule for people titles', () => {
    const [title] = buildSnapshotCriteriaFromSpec(spec, 'people');

    expect(title.description).toContain('also counts: md');
    expect(title.description).toContain('generic title');
  });

  it('should not add the title rule for companies', () => {
    const [title] = buildSnapshotCriteriaFromSpec(spec, 'company');

    expect(title.description).not.toContain('generic title');
  });
});
