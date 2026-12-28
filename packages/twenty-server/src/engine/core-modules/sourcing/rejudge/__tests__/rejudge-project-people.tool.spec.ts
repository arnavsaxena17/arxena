import { RejudgeProjectPeopleTool } from 'src/engine/core-modules/sourcing/rejudge/rejudge-project-people.tool';

const CONTEXT = {
  workspaceId: 'ws',
  projectId: 'project',
  threadId: 'thread-1',
} as never;

const CHECK = {
  mustHaves: ['15 years minimum'],
  passes: 1,
  currentPasses: 1,
  stale: { pass: 0, unknown: 0, fail: 0, unjudged: 0 },
  staleTotal: 0,
  possibleDuplicates: [],
  droppedOut: { total: 0, people: [] },
};

const runState = (overrides: Record<string, unknown> = {}) => ({
  runId: 'run-1',
  status: 'completed',
  total: 2,
  done: 2,
  answered: 2,
  failed: 0,
  filter: { name: 'Judging' },
  judge: { newlyPassed: 1, lostPass: 0, newlyPassedPeople: ['a | CEO | X'] },
  ...overrides,
});

const setup = ({
  active,
  rowIds = ['a', 'b'],
  finished = runState(),
}: {
  active?: Record<string, unknown>;
  rowIds?: string[] | undefined;
  finished?: Record<string, unknown>;
} = {}) => {
  const rejudge = {
    rowIdsInScope: jest.fn(async () => rowIds),
    check: jest.fn(async () => CHECK),
    run: jest.fn(),
  };
  const runs = {
    getActiveRun: jest.fn(async () => active),
    startJudgeForSelection: jest.fn(async () => ({ runId: 'run-1' })),
    waitForRun: jest.fn(async () => finished),
    summarize: jest.fn((state: Record<string, unknown>) => state),
  };
  const tool = new RejudgeProjectPeopleTool(rejudge as never, runs as never);

  return { tool, rejudge, runs };
};

describe('RejudgeProjectPeopleTool', () => {
  it('should judge the scope as a background run and report it', async () => {
    const { tool, rejudge, runs } = setup();

    const output = await tool.execute(
      { action: 'run', scope: 'passes' },
      CONTEXT,
    );

    expect(rejudge.run).not.toHaveBeenCalled();
    expect(rejudge.rowIdsInScope).toHaveBeenCalledWith(
      'ws',
      'project',
      'thread-1',
      'passes',
      { force: false },
    );
    expect(runs.startJudgeForSelection).toHaveBeenCalledWith(
      expect.objectContaining({ rowIds: ['a', 'b'], savePassesToCrm: false }),
    );
    expect(output.success).toBe(true);
    expect(output.result).toMatchObject({
      run: {
        judged: 2,
        newlyPassed: 1,
        newlyPassedPeople: ['a | CEO | X'],
        remainingInScope: 0,
      },
    });
  });

  it('should save new passes only when asked', async () => {
    const { tool, runs } = setup();

    await tool.execute({ action: 'run', savePasses: true }, CONTEXT);

    expect(runs.startJudgeForSelection).toHaveBeenCalledWith(
      expect.objectContaining({ savePassesToCrm: true }),
    );
  });

  it('should pass force through to the rows it picks', async () => {
    const { tool, rejudge } = setup();

    await tool.execute({ action: 'run', scope: 'all', force: true }, CONTEXT);

    expect(rejudge.rowIdsInScope).toHaveBeenCalledWith(
      'ws',
      'project',
      'thread-1',
      'all',
      { force: true },
    );
  });

  it('should wait on a judge run already going instead of starting another', async () => {
    const { tool, runs } = setup({
      active: runState({ status: 'running', done: 1 }),
      finished: runState({ status: 'running', done: 1, answered: 1 }),
    });

    const output = await tool.execute({ action: 'run' }, CONTEXT);

    expect(runs.startJudgeForSelection).not.toHaveBeenCalled();
    expect(runs.waitForRun).toHaveBeenCalledWith('run-1', expect.any(Number));
    expect(output.result).toMatchObject({ run: { remainingInScope: 1 } });
    expect(output.message).toContain('Still judging');
  });

  it('should not start a run when nobody in the scope needs judging', async () => {
    const { tool, runs } = setup({ rowIds: [] });

    const output = await tool.execute({ action: 'run' }, CONTEXT);

    expect(runs.startJudgeForSelection).not.toHaveBeenCalled();
    expect(output.message).toContain('Nobody in this scope');
  });

  it('should refuse while an AI column is running on the project', async () => {
    const { tool, runs } = setup({
      active: { ...runState({ status: 'running' }), judge: undefined },
    });

    const output = await tool.execute({ action: 'run' }, CONTEXT);

    expect(runs.startJudgeForSelection).not.toHaveBeenCalled();
    expect(output.success).toBe(false);
    expect(output.message).toContain('AI column');
  });
});
