import { RejudgePeopleService } from 'src/engine/core-modules/sourcing/rejudge/rejudge-people.service';

const brief = (description: string) => ({
  kind: 'brief',
  at: '2026-12-21T00:00:00.000Z',
  requestType: 'population',
  target: 10,
  who: 'Plant head',
  criteria: [{ description, mustHave: true }],
  assumptions: [],
  threadId: 'thread-1',
});

const person = (id: string, otherFields: Record<string, unknown>) => ({
  id,
  name: id,
  title: 'Plant Head',
  companyName: '',
  linkedinUrl: '',
  otherFields: { fitmentStage: 'snapshot', ...otherFields },
});

const verdict = (outcome: 'pass' | 'fail') => ({
  outcome,
  score: outcome === 'pass' ? 1 : 0,
  reason: `now ${outcome}`,
  failedMustHaves: outcome === 'fail' ? ['hard_0_other'] : [],
});

const setup = (
  people: ReturnType<typeof person>[],
  outcomes: Record<string, 'pass' | 'fail'>,
  answers: Record<string, Record<string, unknown>> = {},
) => {
  let tab = people;
  const events: unknown[] = [brief('15 years minimum')];
  const judge = jest.fn(async ({ subjects }) => {
    const known = subjects.filter(({ id }: { id: string }) => outcomes[id]);

    return new Map(
      known.map(({ id }: { id: string }) => [id, verdict(outcomes[id])]),
    );
  });
  const enqueue = jest.fn();
  const service = new RejudgePeopleService(
    {
      read: async () => events,
      append: async (_w: string, _p: string, event: unknown) =>
        events.push(event),
    } as never,
    {
      get: async () => ({ people: tab }),
      set: async (_w: string, _p: string, next: typeof people) => {
        tab = next;
      },
      update: async (
        _w: string,
        _p: string,
        change: (current: typeof people) => { people: typeof people },
      ) => {
        tab = change(tab).people;

        return tab;
      },
    } as never,
    { judge } as never,
    { enqueue } as never,
    { read: async () => null } as never,
    {
      getAiColumnAnswers: async () => new Map(Object.entries(answers)),
    } as never,
  );

  return { service, judge, enqueue, events, tab: () => tab };
};

const RUN = {
  workspaceId: 'w',
  projectId: 'p',
  threadId: 'thread-1',
} as const;

describe('RejudgePeopleService', () => {
  it('should count a pass with no recorded criteria as outdated', async () => {
    const { service } = setup([person('a', { fitmentOutcome: 'pass' })], {});

    expect(await service.check('w', 'p', 'thread-1')).toMatchObject({
      passes: 1,
      currentPasses: 0,
      stale: { pass: 1 },
      mustHaves: [expect.stringContaining('15 years minimum')],
    });
  });

  it('should name passing and undecided rows that may be one person', async () => {
    const { service } = setup(
      [
        {
          ...person('a', { fitmentOutcome: 'pass' }),
          name: 'Ravi Nair',
          companyName: 'Cera',
        },
        {
          ...person('b', { fitmentOutcome: 'pass' }),
          name: 'ravi nair',
          companyName: 'Roca',
        },
        {
          ...person('c', { fitmentOutcome: 'pass' }),
          name: 'Asha Rao',
          companyName: 'Cera',
        },
        {
          ...person('d', { fitmentOutcome: 'unknown' }),
          name: 'Ravi K Nair',
          companyName: 'Somany',
        },
      ],
      {},
    );
    const check = await service.check('w', 'p', 'thread-1');

    expect(check?.possibleDuplicates).toHaveLength(3);
    expect(check?.possibleDuplicates.join()).not.toContain('Asha');
  });

  it('should count a person listed twice under two spellings once', async () => {
    const { service } = setup(
      ['Sibendra Nath Roy', 'sibendranath roy'].map((name, index) => ({
        ...person(`row-${index}`, { fitmentOutcome: 'pass' }),
        name,
        companyName: 'Kajaria Sanitaryware Pvt. Ltd',
      })),
      {},
    );

    expect(await service.check('w', 'p', 'thread-1')).toMatchObject({
      passes: 1,
    });
  });

  it('should judge a person again when their two rows disagree', async () => {
    const { service, tab } = setup(
      (['pass', 'fail'] as const).map((outcome) => ({
        ...person(outcome, { fitmentOutcome: outcome }),
        name: outcome === 'pass' ? 'Jagdish Panchal' : 'Jagdishpanchal',
        companyName: 'Everest Kanto',
      })),
      { pass: 'pass' },
    );

    await service.run({ ...RUN, scope: 'all' });
    expect(tab()).toHaveLength(1);
    expect(tab()[0].otherFields).toMatchObject({ fitmentOutcome: 'pass' });

    const check = await service.check('w', 'p', 'thread-1');

    expect(check).toMatchObject({ passes: 1, staleTotal: 0 });
  });

  it('should judge outdated passes again and then count only the ones that hold', async () => {
    const { service, events, tab } = setup(
      [
        person('keeps', {
          fitmentOutcome: 'pass',
          inferredYearsExperience: 20,
        }),
        person('loses', {
          fitmentOutcome: 'pass',
          inferredYearsExperience: 12,
        }),
        person('failed', { fitmentOutcome: 'fail' }),
      ],
      { keeps: 'pass', loses: 'fail', failed: 'pass' },
    );
    const run = await service.run({ ...RUN, scope: 'passes' });

    expect(run).toMatchObject({
      rejudged: 2,
      keptPass: 1,
      lostPass: 1,
      newlyPassed: 0,
      remainingInScope: 0,
    });
    expect(await service.check('w', 'p', 'thread-1')).toMatchObject({
      currentPasses: 1,
      stale: { pass: 0, fail: 1 },
    });
    expect(tab()[1].otherFields).toMatchObject({
      fitmentPreviousOutcome: 'pass',
      sourcingStage: 'rejected',
    });
    expect(events.at(-1)).toMatchObject({ kind: 'score', qualifiedDelta: -1 });
  });

  it('should still name who dropped out when asked again later', async () => {
    const { service } = setup(
      [
        person('a', { fitmentOutcome: 'pass' }),
        person('b', { fitmentOutcome: 'pass' }),
      ],
      { a: 'pass', b: 'fail' },
    );

    await service.run({ ...RUN, scope: 'passes' });

    expect((await service.check('w', 'p', 'thread-1'))?.droppedOut).toEqual({
      total: 1,
      people: ['b | Plant Head | fail: now fail'],
    });
  });

  it('should give the judge the years of experience', async () => {
    const { service, judge } = setup(
      [person('a', { fitmentOutcome: 'pass', inferredYearsExperience: 12 })],
      { a: 'fail' },
    );

    await service.run({ ...RUN, scope: 'passes' });

    expect(judge.mock.calls[0][0].subjects[0].evidence).toContain('12 years');
  });

  it('should save a row that newly passes and lift only the judge rejection', async () => {
    const { service, enqueue, tab } = setup(
      [
        person('judge', {
          fitmentOutcome: 'fail',
          sourcingStage: 'rejected',
          sourcingRejectedBy: { by: 'judge' },
        }),
        person('human', {
          fitmentOutcome: 'fail',
          sourcingStage: 'rejected',
          sourcingRejectedBy: { by: 'user' },
        }),
      ],
      { judge: 'pass', human: 'pass' },
    );

    const run = await service.run({ ...RUN, scope: 'all' });

    expect(run?.newlyPassedPeople).toEqual(['judge | Plant Head']);
    expect(tab()[0].otherFields).not.toHaveProperty('sourcingStage');
    expect(tab()[1].otherFields).toHaveProperty('sourcingStage', 'rejected');
    expect(enqueue).toHaveBeenCalledWith(
      expect.objectContaining({ rowKeys: ['judge'] }),
    );
  });

  it('should judge an unscored pass again and move old fails into the fail band', async () => {
    const { service, tab } = setup(
      [
        person('a', { fitmentOutcome: 'pass', fitmentScore: 100 }),
        person('b', { fitmentOutcome: 'fail', fitmentScore: 88 }),
      ],
      { a: 'pass' },
    );

    await service.run({ ...RUN, scope: 'passes' });

    expect(tab()[0].otherFields).toHaveProperty('fitmentBreakdown');
    expect(tab()[1].otherFields).toMatchObject({
      fitmentOutcome: 'fail',
      fitmentScore: 39,
    });
  });

  it('should leave a row the model skipped as outdated', async () => {
    const { service } = setup([person('a', { fitmentOutcome: 'pass' })], {});

    expect(await service.run({ ...RUN, scope: 'passes' })).toMatchObject({
      rejudged: 0,
      notJudged: 1,
      remainingInScope: 1,
    });
  });

  it('should save every chunk and finish a list longer than one chunk', async () => {
    const ids = Array.from({ length: 400 }, (_, index) => `p${index}`);
    const { service, judge } = setup(
      ids.map((id) => person(id, { fitmentOutcome: 'pass' })),
      Object.fromEntries(ids.map((id) => [id, 'pass' as const])),
    );

    expect(await service.run({ ...RUN, scope: 'passes' })).toMatchObject({
      rejudged: 400,
      keptPass: 400,
      remainingInScope: 0,
    });
    expect(judge.mock.calls.length).toBeGreaterThan(2);
  });

  it('should judge only never-judged rows when the scope is unjudged', async () => {
    const { service, judge, tab } = setup(
      [person('old', { fitmentOutcome: 'fail' }), person('new', {})],
      { old: 'pass', new: 'pass' },
    );

    expect(await service.run({ ...RUN, scope: 'unjudged' })).toMatchObject({
      rejudged: 1,
      newlyPassed: 1,
      remainingInScope: 0,
    });
    expect(judge).toHaveBeenCalled();
    expect(tab()[0].otherFields).toMatchObject({ fitmentOutcome: 'fail' });
  });

  it('should take rows already judged under these must-haves only when forced', async () => {
    const { service } = setup(
      [
        person('a', {}),
        person('b', {}),
        person('declined', {
          fitmentOutcome: 'fail',
          sourcingRejectedBy: { by: 'recruiter' },
        }),
      ],
      { a: 'fail', b: 'fail' },
    );

    await service.run({ ...RUN, scope: 'all' });

    expect(await service.rowIdsInScope('w', 'p', 'thread-1', 'all')).toEqual(
      [],
    );
    expect(
      await service.rowIdsInScope('w', 'p', 'thread-1', 'all', {
        force: true,
      }),
    ).toEqual(['a', 'b']);
  });

  it('should judge hunted people again and leave a thin profile undecided', async () => {
    const hunted = (id: string, fields: Record<string, unknown>) =>
      person(id, {
        foundVia: 'find_people_by_company',
        fitmentStage: 'profile',
        fitmentOutcome: 'fail',
        ...fields,
      });
    const { service, judge, tab } = setup(
      [
        hunted('known', { experienceYears: 28 }),
        hunted('thin', {}),
        person('searched', { fitmentOutcome: 'fail' }),
      ],
      { known: 'pass', searched: 'pass' },
    );
    const run = await service.run({ ...RUN, scope: 'hunted' });
    const judged = judge.mock.calls.flatMap(([input]) =>
      input.subjects.map((subject: { id: string; evidence: string }) => ({
        id: subject.id,
        stage: input.stage,
        evidence: subject.evidence,
      })),
    );

    expect(run).toMatchObject({ newlyPassed: 1, remainingInScope: 0 });
    expect(judged).toEqual([
      {
        id: 'known',
        stage: 'snapshot',
        evidence: expect.stringContaining('at least 28 years'),
      },
      {
        id: 'thin',
        stage: 'snapshot',
        evidence: expect.stringContaining('not shown'),
      },
    ]);
    expect(tab()[2].otherFields).toMatchObject({ fitmentOutcome: 'fail' });
  });
});

describe('RejudgePeopleService selection', () => {
  it('should judge only the selected rows, whatever their verdict, and report each change', async () => {
    const { service, judge, enqueue } = setup(
      [
        person('a', { fitmentOutcome: 'fail', fitmentScore: 20 }),
        person('b', { fitmentOutcome: 'fail', fitmentScore: 20 }),
      ],
      { a: 'pass', b: 'pass' },
    );

    const run = await service.run({
      ...RUN,
      scope: 'passes',
      rowIds: ['a'],
      screen: false,
      savePassesToCrm: false,
    });

    expect(judge).toHaveBeenCalledWith(
      expect.objectContaining({ screen: false }),
    );
    expect(
      judge.mock.calls[0][0].subjects.map(({ id }: { id: string }) => id),
    ).toEqual(['a']);
    expect(run?.changes).toEqual([
      expect.objectContaining({
        id: 'a',
        before: expect.objectContaining({ outcome: 'fail', score: 20 }),
        after: expect.objectContaining({ outcome: 'pass' }),
      }),
    ]);
    expect(enqueue).not.toHaveBeenCalled();
  });
});

describe('RejudgePeopleService AI column answers', () => {
  it('should show the judge what the AI columns found, without saving it on the tab row', async () => {
    const { service, judge, tab } = setup(
      [person('a', { fitmentOutcome: 'pass' })],
      { a: 'pass' },
      { a: { bedCount: 'unknown', wardSize: 400 } },
    );

    await service.run({ ...RUN, scope: 'all' });

    expect(judge.mock.calls[0][0].subjects[0].evidence).toContain(
      'bedCount: unknown; wardSize: 400',
    );
    expect(tab()[0].otherFields).not.toHaveProperty('wardSize');
  });
});
