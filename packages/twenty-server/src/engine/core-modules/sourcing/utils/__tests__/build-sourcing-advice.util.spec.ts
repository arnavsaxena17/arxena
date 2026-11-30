import { buildSourcingAdvice } from 'src/engine/core-modules/sourcing/utils/build-sourcing-advice.util';

const base = {
  returned: 25,
  newRows: 20,
  judged: { pass: 18, unknown: 2, fail: 5 },
  exhausted: false,
  capped: false,
  remainingToTarget: 50,
};

describe('buildSourcingAdvice', () => {
  it('should stop when the target is met', () => {
    expect(buildSourcingAdvice({ ...base, remainingToTarget: 0 }).next).toBe(
      'stop',
    );
  });

  it('should broaden when the query returned nothing', () => {
    expect(buildSourcingAdvice({ ...base, returned: 0, newRows: 0 }).next).toBe(
      'broaden',
    );
  });

  it('should refine when few judged rows fit', () => {
    expect(
      buildSourcingAdvice({
        ...base,
        judged: { pass: 2, unknown: 3, fail: 20 },
      }).next,
    ).toBe('refine');
  });

  it('should switch source when most rows were already on the tab', () => {
    expect(buildSourcingAdvice({ ...base, newRows: 2 }).next).toBe(
      'switch_source',
    );
  });

  it('should ask for slicing when the query is capped', () => {
    const advice = buildSourcingAdvice({ ...base, capped: true });

    expect(advice.next).toBe('refine');
    expect(advice.why).toContain('Slice');
  });

  it('should continue when the page fits and brought new rows', () => {
    expect(buildSourcingAdvice(base).next).toBe('continue');
  });

  it('should not refine on too few judged rows', () => {
    expect(
      buildSourcingAdvice({
        ...base,
        returned: 3,
        newRows: 3,
        judged: { pass: 0, unknown: 0, fail: 3 },
      }).next,
    ).toBe('continue');
  });
});
