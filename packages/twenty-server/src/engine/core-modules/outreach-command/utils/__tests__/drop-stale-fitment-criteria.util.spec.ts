import { dropStaleFitmentCriteria } from 'src/engine/core-modules/outreach-command/utils/drop-stale-fitment-criteria.util';

const verdictMeta = {
  type: 'enum',
  enumValues: ['pass', 'fail', 'unknown'],
};

describe('dropStaleFitmentCriteria', () => {
  it('should drop the previous rubric verdicts when a new rubric is written', () => {
    const current = {
      fitmentOutcome: 'pass',
      exp15Plus: 'pass',
      openToAbuRoad: 'unknown',
      network: 'DISTANCE_2',
      aiColumns: {
        fitmentOutcome: verdictMeta,
        exp15Plus: verdictMeta,
        openToAbuRoad: { ...verdictMeta, fitmentCriterion: true },
        peopleFound: { type: 'enum', enumValues: ['Found', 'Not found'] },
      },
    };
    const incoming = {
      aiColumns: {
        experience15Plus: { ...verdictMeta, fitmentCriterion: true },
      },
    };

    expect(dropStaleFitmentCriteria(current, incoming)).toEqual({
      fitmentOutcome: 'pass',
      network: 'DISTANCE_2',
      aiColumns: {
        fitmentOutcome: verdictMeta,
        peopleFound: { type: 'enum', enumValues: ['Found', 'Not found'] },
      },
    });
  });

  it('should keep a criterion the new rubric still has', () => {
    const current = {
      exp15Plus: 'fail',
      aiColumns: { exp15Plus: { ...verdictMeta, fitmentCriterion: true } },
    };
    const incoming = {
      exp15Plus: 'pass',
      aiColumns: { exp15Plus: { ...verdictMeta, fitmentCriterion: true } },
    };

    expect(dropStaleFitmentCriteria(current, incoming)).toBe(current);
  });

  it('should leave the row alone for a write that is not a fitment run', () => {
    const current = {
      exp15Plus: 'pass',
      aiColumns: { exp15Plus: verdictMeta },
    };

    expect(
      dropStaleFitmentCriteria(current, {
        aiColumns: { summary: { type: 'text' } },
      }),
    ).toBe(current);
  });
});
