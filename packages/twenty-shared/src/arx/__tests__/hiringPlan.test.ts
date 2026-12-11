import {
  computeHiringPlanStages,
  countHiringFunnelActuals,
  parseHiringPlan,
} from '../hiringPlan';
import {
  applyOutreachConfigPatch,
  parseOutreachConfig,
} from '../outreachConfig';

// Senior plant role in a small town (the skill's worked example)
const plantHeadRates = {
  approached: { min: 0.65, max: 0.65 },
  interested: { min: 0.25, max: 0.3 },
  shortlisted: { min: 0.35, max: 0.4 },
  presented: { min: 0.65, max: 0.7 },
  final_rounds: { min: 0.35, max: 0.4 },
  offers: { min: 0.5, max: 0.5 },
  joined: { min: 0.7, max: 0.7 },
};

describe('computeHiringPlanStages', () => {
  it('should work back from one hire to every stage', () => {
    const stages = computeHiringPlanStages({ hires: 1, rates: plantHeadRates });
    const byKey = Object.fromEntries(
      stages.map((stage) => [stage.key, [stage.targetMin, stage.targetMax]]),
    );

    expect(byKey.joined).toEqual([1, 1]);
    expect(byKey.offers).toEqual([2, 2]);
    expect(byKey.final_rounds).toEqual([3, 3]);
    expect(byKey.presented).toEqual([8, 9]);
    expect(byKey.shortlisted).toEqual([11, 13]);
    expect(byKey.interested).toEqual([26, 36]);
    expect(byKey.approached).toEqual([86, 144]);
    expect(byKey.mapped).toEqual([131, 221]);
  });

  it('should scale with the number of hires', () => {
    const [mapped] = computeHiringPlanStages({
      hires: 2,
      rates: plantHeadRates,
    });

    expect(mapped.targetMin).toBe(262);
  });
});

describe('countHiringFunnelActuals', () => {
  it('should count a later stage in every earlier one', () => {
    const actuals = countHiringFunnelActuals([
      {
        candConversationStatus: 'ONLY_ADDED_NO_CONVERSATION',
        status: 'SOURCED',
      },
      {
        candConversationStatus: 'CONVERSATION_STARTED_HAS_NOT_RESPONDED',
        status: 'SOURCED',
      },
      { candConversationStatus: 'CANDIDATE_IS_KEEN_TO_CHAT', status: null },
      {
        candConversationStatus: 'CONVERSATION_CLOSED_TO_BE_CONTACTED',
        status: 'SCREENING',
      },
      {
        candConversationStatus: 'INTERVIEW_SCHEDULED',
        status: 'CLIENT_INTERVIEW',
      },
      { candConversationStatus: 'CANDIDATE_REFUSES_TO_RELOCATE', status: null },
    ]);

    expect(actuals).toEqual({
      mapped: 6,
      approached: 5,
      interested: 3,
      shortlisted: 2,
      presented: 1,
      final_rounds: 1,
      offers: 0,
      joined: null,
    });
  });
});

describe('hiringPlan in outreachConfig', () => {
  const hiringPlan = {
    v: 1 as const,
    hires: 1,
    targetDate: null,
    stages: computeHiringPlanStages({ hires: 1, rates: plantHeadRates }),
    assumptions: ['Small town: location is the main filter'],
    status: 'agreed' as const,
    createdAt: '2026-12-11T00:00:00.000Z',
    updatedAt: '2026-12-11T00:00:00.000Z',
  };

  it('should survive parsing and outreach setting changes', () => {
    const patched = applyOutreachConfigPatch({
      existing: parseOutreachConfig({ v: 1, hiringPlan }),
      patch: { sendTimezone: 'Asia/Kolkata' },
    });

    expect(patched.hiringPlan).toEqual(hiringPlan);
  });

  it('should reject a plan without stages', () => {
    expect(parseHiringPlan({ hires: 1, stages: [] })).toBeNull();
  });
});
