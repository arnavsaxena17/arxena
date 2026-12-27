import { buildPassthroughMeteredLlm } from 'src/engine/core-modules/metered-llm/__tests__/passthrough-metered-llm';
import { screenPeople } from 'src/engine/core-modules/judge/screen-people.util';
import { JudgeService } from 'src/engine/core-modules/judge/judge.service';
import {
  buildSnapshotCriteriaFromSpec,
  SourcingJudgeService,
  toSourcingJudgeSubject,
} from 'src/engine/core-modules/judge/sourcing-judge.service';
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

const noEmployerFacts = {
  describeEmployers: async () => new Map(),
} as never;

describe('toSourcingJudgeSubject', () => {
  it('should say a Resdex preview is reachable, and nothing for other sources', () => {
    const row = { key: 'a', name: 'A', title: 'Plant Head' };

    expect(
      toSourcingJudgeSubject({
        ...row,
        otherFields: { dataSource: 'resdex_naukri' },
      } as never).contact,
    ).toContain('Reachable');
    expect(
      toSourcingJudgeSubject({
        ...row,
        otherFields: { dataSource: 'hiring_naukri' },
      } as never).contact,
    ).toBeUndefined();
  });

  it('should judge a Naukri row on every field it holds, never on an earlier verdict', () => {
    const subject = toSourcingJudgeSubject({
      key: 'a',
      name: 'A',
      title: 'Plant Head',
      about: 'short listing text',
      otherFields: {
        dataSource: 'resdex_naukri',
        preferredLocations: 'Pune, Nashik',
        lastActive: '2026-12-19',
        'Q: Willing to relocate?': 'Yes',
        fitmentOutcome: 'fail',
        sourcingRejectedBy: { by: 'judge' },
      },
    } as never);

    expect(subject.evidence).toContain('Preferred locations: Pune, Nashik');
    expect(subject.evidence).toContain('Last active on Naukri: 2026-12-19');
    expect(subject.evidence).toContain('Willing to relocate? A: Yes');
    expect(subject.evidence).not.toContain('short listing text');
    expect(subject.evidence).not.toContain('fail');
    expect(subject.evidenceMaxChars).toBeGreaterThan(1500);
  });
});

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

describe('SourcingJudgeService screening', () => {
  const GOOGLE = 'google/gemini-decision-2';
  const people = ['sure', 'unsure', 'fits'].map((id) => ({
    id,
    name: `name-${id}`,
    title: id,
    company: 'y',
    location: '',
  }));
  const missedBy: Record<string, number> = {
    sure: 0.96,
    unsure: 0.7,
    fits: 0,
    thin: 0,
    'thin-and-missed': 0.96,
  };
  const thinBy: Record<string, number> = { thin: 0.9, 'thin-and-missed': 0.9 };
  const answer = (missed: number, thin = 0) => ({
    model: '',
    answers: {
      hard_0_title: {
        type: 'choice',
        choice: missed > 0.5 ? 'missed' : 'met',
        probabilities: { met: 1 - missed, maybe: 0, missed },
      },
      enough_data: {
        type: 'choice',
        choice: thin > 0.5 ? 'thin' : 'enough',
        probabilities: { enough: 1 - thin, thin },
      },
    },
  });
  const judgeWith = async (failing: string[], subjects = people) => {
    const evaluate = jest.fn(
      async ({
        model,
        state,
      }: {
        model: string;
        state: { person: { title: string } };
        questions: Record<string, unknown>;
      }) => {
        if (failing.includes(model)) {
          throw new Error('down');
        }

        return answer(
          missedBy[state.person.title] ?? 0,
          thinBy[state.person.title] ?? 0,
        );
      },
    );
    const judgeStage = jest.fn(
      async (rows: Array<{ id: string }>, _spec: unknown) => ({
        results: new Map(
          rows.map(({ id }) => [
            id,
            {
              verdicts: {
                hard_0_title: 'pass',
                soft_0_industry: 'pass',
                exclude_0_company: 'pass',
              },
              reason: '',
            },
          ]),
        ),
        stats: {},
      }),
    );
    const judgements = await new SourcingJudgeService(
      { judgeStage } as never,
      { evaluate } as never,
      noEmployerFacts,
      buildPassthroughMeteredLlm(),
    ).judge({ workspaceId: 'workspace-1', entity: 'people', subjects, spec });

    return {
      evaluate,
      sentToModel: judgeStage.mock.calls.at(-1)?.[0].map(({ id }) => id),
      judgements,
    };
  };

  it('should turn away only people the first check is sure about', async () => {
    const { sentToModel, judgements, evaluate } = await judgeWith([]);

    expect(sentToModel).toEqual(['unsure', 'fits']);
    expect(judgements.get('sure')).toMatchObject({
      outcome: 'fail',
      failedMustHaves: ['hard_0_title'],
    });
    expect(judgements.get('sure')?.reason).toContain('CEO');
    expect(judgements.get('unsure')?.outcome).toBe('pass');
    expect(evaluate.mock.calls.every(([{ model }]) => model === GOOGLE)).toBe(
      true,
    );
  });

  it('should ask only about requirements, without the name', async () => {
    const { evaluate } = await judgeWith([]);
    const [{ state, questions }] = evaluate.mock.calls[0];

    expect(Object.keys(questions)).toEqual([
      'hard_0_title',
      'soft_0_industry',
      'exclude_0_company',
      'enough_data',
      'grade_role_level',
      'grade_industry_closeness',
      'grade_scale',
      'grade_level_credibility',
      'grade_employer_calibre',
      'grade_career_trajectory',
      'grade_career_stability',
      'grade_education_tier',
    ]);
    expect(state.person).not.toHaveProperty('name');
  });

  it('should ask only the hard requirements when screen passes are off', async () => {
    process.env.SOURCING_JUDGE_SCREEN_PASS = 'off';

    try {
      const { evaluate } = await judgeWith([]);

      expect(Object.keys(evaluate.mock.calls[0][0].questions)).toEqual([
        'hard_0_title',
        'enough_data',
      ]);
    } finally {
      delete process.env.SOURCING_JUDGE_SCREEN_PASS;
    }
  });

  describe('screen passes', () => {
    const met = (probability: number) => ({
      type: 'choice',
      choice: probability >= 0.5 ? 'met' : 'maybe',
      probabilities: {
        met: probability,
        maybe: 1 - probability,
        missed: 0,
      },
    });
    const sureOf: Record<string, number> = {
      sure: 0.9,
      'unsure-exclusion': 0.9,
      unsure: 0.5,
    };
    const evaluate = jest.fn(
      async ({ state }: { state: { person: { title: string } } }) => {
        const title = state.person.title;

        return {
          model: '',
          answers: {
            hard_0_title: met(sureOf[title] ?? 0),
            soft_0_industry: met(0.9),
            exclude_0_company: met(title === 'unsure-exclusion' ? 0.4 : 0.9),
            enough_data: {
              type: 'choice',
              choice: 'enough',
              probabilities: { enough: 1, thin: 0 },
            },
            grade_role_level: {
              type: 'score',
              score: 3.2,
              probabilities: {},
            },
            grade_industry_closeness: {
              type: 'score',
              score: 2,
              probabilities: {},
            },
          },
          usage: { inputTokens: 10, costUsd: 0.0001 },
        };
      },
    );
    const judgeStage = jest.fn(
      async (rows: Array<{ id: string }>, _spec: unknown) => ({
        results: new Map(
          rows.map(({ id }) => [
            id,
            {
              verdicts: {
                hard_0_title: 'pass',
                soft_0_industry: 'pass',
                exclude_0_company: 'pass',
              },
              reason: '',
            },
          ]),
        ),
        stats: {},
      }),
    );
    const subjects = ['sure', 'unsure-exclusion', 'unsure'].map((id) => ({
      id,
      name: id,
      title: id,
      company: 'y',
      location: '',
    }));

    beforeEach(() => {
      jest.clearAllMocks();
    });

    it('should settle people sure to meet every must-have, with grades, and send the rest on', async () => {
      const judgements = await new SourcingJudgeService(
        { judgeStage } as never,
        { evaluate } as never,
        noEmployerFacts,
        buildPassthroughMeteredLlm(),
      ).judge({ workspaceId: 'workspace-1', entity: 'people', subjects, spec, stage: 'profile' });

      expect(judgeStage.mock.calls[0][0].map(({ id }) => id)).toEqual([
        'unsure-exclusion',
        'unsure',
      ]);
      expect(judgements.get('sure')).toMatchObject({
        outcome: 'pass',
        subscores: { role_level: 4, industry_closeness: 3 },
      });
      expect(judgements.get('sure')?.reason).toContain(
        'google/gemini-decision-2 screen',
      );
    });

    it('should not settle anyone when the judgement asks more than the brief', async () => {
      await new SourcingJudgeService(
        { judgeStage } as never,
        { evaluate } as never,
        noEmployerFacts,
        buildPassthroughMeteredLlm(),
      ).judge({
        workspaceId: 'workspace-1',
        entity: 'people',
        subjects,
        spec,
        stage: 'profile',
        criteria: ['Speaks Tamil'],
      });

      expect(judgeStage.mock.calls[0][0]).toHaveLength(3);
    });
  });

  it('should use the second model when the first fails, and stop trying it', async () => {
    const many = Array.from({ length: 60 }, (_, index) => ({
      ...people[0],
      id: `sure-${index}`,
    }));
    const { sentToModel, judgements, evaluate } = await judgeWith(
      [GOOGLE],
      many,
    );

    expect(sentToModel).toEqual([]);
    expect(judgements.size).toBe(60);
    expect(
      evaluate.mock.calls.filter(([{ model }]) => model === GOOGLE).length,
    ).toBeLessThan(25);
  });

  it('should ask the second model when the first never answers', async () => {
    jest.useFakeTimers();
    const evaluate = jest.fn(({ model }: { model: string }) =>
      model === GOOGLE ? new Promise(() => {}) : Promise.resolve(answer(0.96)),
    );
    const screening = screenPeople({
      decisionsService: { evaluate } as never,
      records: [{ id: 'sure', title: 'sure' }],
      criteria: buildSnapshotCriteriaFromSpec(spec, 'people').slice(0, 1),
    });

    await jest.advanceTimersByTimeAsync(10_000);
    const { sureFails, unanswered } = await screening;

    jest.useRealTimers();
    expect([...sureFails.keys()]).toEqual(['sure']);
    expect(unanswered).toBe(0);
  });

  it('should not send people the first check is sure show too little data', async () => {
    const thinPeople = ['thin', 'thin-and-missed', 'fits'].map((id) => ({
      ...people[0],
      id,
      title: id,
    }));
    const { sentToModel, judgements } = await judgeWith([], thinPeople);

    expect(sentToModel).toEqual(['fits']);
    expect(judgements.get('thin')).toMatchObject({ outcome: 'unknown' });
    expect(judgements.get('thin')?.reason).toContain('Too little data');
    // A clear miss is a real fail, not a data gap
    expect(judgements.get('thin-and-missed')).toMatchObject({
      outcome: 'fail',
      failedMustHaves: ['hard_0_title'],
    });
  });

  it('should fail a person with too little data at the profile stage', async () => {
    const evaluate = jest.fn(async () => answer(0, 0.9));
    const judgeStage = jest.fn(async () => ({
      results: new Map(),
      stats: {},
    }));
    const judgements = await new SourcingJudgeService(
      { judgeStage } as never,
      { evaluate } as never,
      noEmployerFacts,
      buildPassthroughMeteredLlm(),
    ).judge({
      workspaceId: 'workspace-1',
      entity: 'people',
      subjects: [people[0]],
      spec,
      stage: 'profile',
    });

    expect(judgements.get('sure')?.outcome).toBe('fail');
    expect(judgements.get('sure')?.reason).toContain('Too little data');
  });

  it('should judge an empty row by code, with no model call', async () => {
    const empty = {
      id: 'empty',
      name: 'x',
      title: 'NA',
      company: '-',
      location: '',
    };
    const { sentToModel, judgements, evaluate } = await judgeWith(
      [],
      [empty, people[2]],
    );

    expect(sentToModel).toEqual(['fits']);
    expect(judgements.get('empty')?.outcome).toBe('unknown');
    expect(
      evaluate.mock.calls.some(([{ state }]) => state.person.title === 'NA'),
    ).toBe(false);
  });

  it('should send everyone to the model when no first check answers', async () => {
    const { sentToModel } = await judgeWith([GOOGLE, 'typesafe/jev-1.14']);

    expect(sentToModel).toEqual(['sure', 'unsure', 'fits']);
  });

  it("should give the screen the facts of each person's employers", async () => {
    const evaluate = jest.fn(async (_request: { state: unknown }) =>
      answer(0.9),
    );

    await screenPeople({
      decisionsService: { evaluate } as never,
      records: [{ id: 'a', title: 'Plant Head', company: 'Kuvag' }],
      criteria: buildSnapshotCriteriaFromSpec(spec, 'people').slice(0, 1),
      employersById: new Map([['a', ['Kuvag', 'Unlisted Co']]]),
      employerFacts: new Map([['Kuvag', 'Composite polymer insulators']]),
    });

    expect(evaluate.mock.calls[0][0].state).toEqual({
      person: { title: 'Plant Head', company: 'Kuvag' },
      employerFacts: { Kuvag: 'Composite polymer insulators' },
    });
  });
});

describe('toSourcingJudgeSubject employers', () => {
  it('should list the current and recent employers, skipping placeholders', () => {
    expect(
      toSourcingJudgeSubject({
        key: 'a',
        name: 'A',
        title: 'Plant Head',
        companyName: 'Kuvag India',
        otherFields: {
          experience: [
            { company: { name: 'Kuvag India' } },
            { company: { name: 'NA' } },
            { company: { name: 'Deccan Enterprises' } },
          ],
        },
      } as never).employers,
    ).toEqual(['Kuvag India', 'Deccan Enterprises']);
  });
});

describe('JudgeService reasoning effort', () => {
  const judgementSpec = {
    workspaceId: 'workspace-1',
    name: 'Sourcing snapshot',
    subject: 'person' as const,
    stage: 'profile' as const,
    criteria: buildSnapshotCriteriaFromSpec(spec, 'people'),
    metadataFields: ['title'],
    model: 'google/gemini-3.8-flash',
  };

  afterEach(() => {
    delete process.env.SOURCING_JUDGE_REASONING;
  });

  it('should ask the judge model for low reasoning by default', () => {
    expect(
      new JudgeService({} as never).toFilterSpec(judgementSpec).reasoningEffort,
    ).toBe('low');
  });

  it('should let the environment raise the reasoning effort', () => {
    process.env.SOURCING_JUDGE_REASONING = 'high';

    expect(
      new JudgeService({} as never).toFilterSpec(judgementSpec).reasoningEffort,
    ).toBe('high');
  });
});
