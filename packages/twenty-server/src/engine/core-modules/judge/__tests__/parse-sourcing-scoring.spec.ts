import { parseSourcingScoring } from 'twenty-shared/arx';

const anchors = { high: 'over quota', mid: 'near quota', low: 'under quota' };

describe('parseSourcingScoring', () => {
  it('should keep the dimensions written for the mandate and nothing else', () => {
    expect(
      parseSourcingScoring({
        dimensions: [
          { key: 'quota_attainment', weight: 60, anchors },
          { key: 'no_anchors', weight: 60 },
          { key: 'one_anchor', weight: 60, anchors: { high: 'over quota' } },
        ],
      }),
    ).toEqual({
      dimensions: [{ key: 'quota_attainment', weight: 60, anchors }],
    });
  });

  it('should ignore the role grade and function an older mandate saved', () => {
    expect(
      parseSourcingScoring({
        grade: 'leadership',
        functionRoot: 'operations',
        dimensions: [],
      }),
    ).toBeUndefined();
  });
});
