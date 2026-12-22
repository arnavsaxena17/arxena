import { type OutreachEphemeralPerson } from 'src/engine/core-modules/outreach-command/services/outreach-people-cache.service';
import { readCurrentVerdicts } from 'src/engine/core-modules/sourcing/utils/read-current-verdicts.util';

const person = (id: string, otherFields: Record<string, unknown>) =>
  ({ id, name: id, title: '', otherFields }) as OutreachEphemeralPerson;

const current = {
  fitmentCriteria: 'now',
  fitmentStage: 'snapshot',
  fitmentScore: 80,
};

describe('readCurrentVerdicts', () => {
  const people = [
    person('graded', {
      ...current,
      fitmentOutcome: 'pass',
      fitmentBreakdown: 'Role 4/5',
    }),
    person('ungraded', { ...current, fitmentOutcome: 'pass' }),
    person('failed', {
      ...current,
      fitmentOutcome: 'fail',
      sourcingRejectedBy: { by: 'judge', flags: ['hard_0'] },
    }),
    person('old', {
      ...current,
      fitmentOutcome: 'fail',
      fitmentCriteria: 'before',
    }),
    person('unjudged', {}),
  ];

  it('should reuse only verdicts given on the same criteria', () => {
    const verdicts = readCurrentVerdicts({
      people,
      criteriaFingerprint: 'now',
      stage: 'snapshot',
    });

    expect([...verdicts.keys()]).toEqual(['graded', 'failed']);
    expect(verdicts.get('failed')?.failedMustHaves).toEqual(['hard_0']);
  });

  it('should judge a snapshot again when a full profile arrives', () => {
    expect(
      readCurrentVerdicts({
        people,
        criteriaFingerprint: 'now',
        stage: 'profile',
      }).size,
    ).toBe(0);
  });

  it('should reuse nothing without criteria', () => {
    expect(
      readCurrentVerdicts({
        people,
        criteriaFingerprint: undefined,
        stage: 'snapshot',
      }).size,
    ).toBe(0);
  });
});
