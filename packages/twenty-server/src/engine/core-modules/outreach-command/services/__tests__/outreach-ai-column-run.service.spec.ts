import { OutreachAiColumnRunService } from 'src/engine/core-modules/outreach-command/services/outreach-ai-column-run.service';
import { type OutreachTabRow } from 'src/engine/core-modules/outreach-command/services/outreach-tab.service';

const buildRow = (
  id: string,
  otherFields: Record<string, unknown> = {},
): OutreachTabRow => ({
  id,
  source: 'crm',
  name: `Person ${id}`,
  title: 'Chief Executive Officer',
  companyName: `Company ${id}`,
  otherFields,
});

const FILTER = {
  name: 'Is CEO',
  prompt: 'CEO?',
  selectedModel: 'decisions',
  fields: [{ name: 'isCeo', type: 'boolean' as const }],
  selectedMetadataFields: ['name', 'jobTitle'],
};

const setup = ({
  rows,
  evaluate,
  judgeChunk,
  course,
  previewRowIds,
}: {
  rows: OutreachTabRow[];
  evaluate?: jest.Mock;
  judgeChunk?: jest.Mock;
  course?: { choice: string; probability: number };
  previewRowIds?: string[];
}) => {
  const store = new Map<string, unknown>();
  const cache = {
    get: jest.fn(async (key: string) => store.get(key)),
    set: jest.fn(async (key: string, value: unknown) => {
      store.set(key, JSON.parse(JSON.stringify(value)));
    }),
    del: jest.fn(async (key: string) => {
      store.delete(key);
    }),
  };
  const queue = { add: jest.fn(async () => undefined) };
  const column = {
    getPreviewState: jest.fn(async () => ({
      previewId: 'preview-1',
      workspaceId: 'ws',
      projectId: 'project',
      tab: 'people',
      filter: FILTER,
      previewedRows: {},
      ...(previewRowIds ? { rowIds: previewRowIds } : {}),
    })),
    evaluateRows:
      evaluate ??
      jest.fn(async (chunkRows: OutreachTabRow[]) => ({
        results: chunkRows.map((row) => ({
          id: row.id,
          name: row.name,
          status: 'answered',
          values: { isCeo: true },
        })),
        usage: {
          engine: 'openai',
          model: 'gpt-6-luna',
          calls: chunkRows.length,
          webSearchCalls: 0,
          inputTokens: 10,
          outputTokens: 1,
          estimatedCostUsd: 0.001,
          durationMs: 5,
        },
      })),
  };
  const tab = {
    getAll: jest.fn(async () => rows),
    writeOtherFields: jest.fn(async () => ({
      ephemeralUpdated: 0,
      crmUpdated: 1,
    })),
  };
  const tableView = { get: jest.fn(async () => null as unknown) };
  const realtime = {
    notifyAiColumnProgress: jest.fn(),
    notifyProjectCacheUpdated: jest.fn(),
  };
  const evaluateDecision = jest.fn(async () => ({
    model: 'jev',
    answers: {
      course: {
        type: 'choice',
        choice: course?.choice,
        probabilities: { [course?.choice ?? '']: course?.probability },
      },
    },
  }));
  const service = new OutreachAiColumnRunService(
    cache as never,
    queue as never,
    column as never,
    tab as never,
    realtime as never,
    tableView as never,
    undefined,
    undefined,
    undefined,
    { get: jest.fn(() => ({ judgeChunk })) } as never,
    { evaluateDecision } as never,
    { isConfigured: () => course !== undefined } as never,
  );

  return {
    evaluateDecision,
    service,
    queue,
    tab,
    realtime,
    column,
    store,
    tableView,
  };
};

describe('OutreachAiColumnRunService', () => {
  it('should skip rows that already have the column and queue the first chunk', async () => {
    const { service, queue } = setup({
      rows: [buildRow('a', { isCeo: true }), buildRow('b'), buildRow('c')],
    });

    const state = await service.startRun({
      workspaceId: 'ws',
      projectId: 'project',
      tab: 'people',
      previewId: 'preview-1',
    });

    expect(state.total).toBe(2);
    expect(state.done).toBe(0);
    expect(state.units.flat()).toEqual(['b', 'c']);
    expect(queue.add).toHaveBeenCalledTimes(1);
  });

  it('should only process the first N unfilled rows when rowLimit is set', async () => {
    const { service, queue } = setup({
      rows: [
        buildRow('a'),
        buildRow('b'),
        buildRow('c'),
        buildRow('d'),
        buildRow('e'),
      ],
    });

    const state = await service.startRun({
      workspaceId: 'ws',
      projectId: 'project',
      tab: 'people',
      previewId: 'preview-1',
      rowLimit: 3,
    });

    expect(state.total).toBe(3);
    expect(state.units.flat()).toEqual(['a', 'b', 'c']);
    expect(queue.add).toHaveBeenCalledTimes(1);
  });

  it('should skip a filled head when rowLimit caps unfilled rows', async () => {
    const { service, queue } = setup({
      rows: [
        buildRow('a', { isCeo: true }),
        buildRow('b', { isCeo: true }),
        buildRow('c'),
        buildRow('d'),
        buildRow('e'),
      ],
    });

    const state = await service.startRun({
      workspaceId: 'ws',
      projectId: 'project',
      tab: 'people',
      previewId: 'preview-1',
      rowLimit: 3,
    });

    expect(state.total).toBe(3);
    expect(state.units.flat()).toEqual(['c', 'd', 'e']);
    expect(queue.add).toHaveBeenCalledTimes(1);
  });

  it('should limit the run to chat_upserts row ids from the cache', async () => {
    const { service, queue } = setup({
      rows: [buildRow('a'), buildRow('b'), buildRow('c')],
    });
    const chatWrites = {
      read: jest.fn(async () => ['b', 'c']),
    };

    (
      service as unknown as {
        chatTabWritesService: typeof chatWrites;
      }
    ).chatTabWritesService = chatWrites;

    const state = await service.startRun({
      workspaceId: 'ws',
      projectId: 'project',
      tab: 'people',
      previewId: 'preview-1',
      rowScope: 'chat_upserts',
      threadId: 'thread-1',
    });

    expect(chatWrites.read).toHaveBeenCalledWith(
      'thread-1',
      'project',
      'people',
    );
    expect(state.units.flat()).toEqual(['b', 'c']);
    expect(queue.add).toHaveBeenCalledTimes(1);
  });

  it('should run only rows that match the applied view when onlyViewMatches is set', async () => {
    const { service, tableView } = setup({
      rows: [
        buildRow('a', { fit: 'yes' }),
        buildRow('b', { fit: 'no' }),
        buildRow('c', { fit: 'yes' }),
      ],
    });

    tableView.get.mockResolvedValueOnce({
      filters: [
        {
          columnId: 'otherFields.fit',
          kind: 'values',
          values: ['yes'],
        },
      ],
      sort: null,
    });

    const state = await service.startRun({
      workspaceId: 'ws',
      projectId: 'project',
      tab: 'people',
      previewId: 'preview-1',
      onlyViewMatches: true,
    });

    expect(state.total).toBe(2);
    expect(state.units.flat()).toEqual(['a', 'c']);
  });

  it('should write a failed marker, not a value, for rows the model could not answer', async () => {
    const evaluate = jest.fn(async (chunkRows: OutreachTabRow[]) => ({
      results: chunkRows.map((row) => ({
        id: row.id,
        name: row.name,
        status: row.id === 'b' ? 'failed' : 'answered',
        values: row.id === 'b' ? {} : { isCeo: true },
        ...(row.id === 'b' ? { error: 'timeout' } : {}),
      })),
      usage: {
        engine: 'openai',
        model: 'gpt-6-luna',
        calls: 2,
        webSearchCalls: 0,
        inputTokens: 20,
        outputTokens: 2,
        estimatedCostUsd: 0.002,
        durationMs: 5,
      },
    }));
    const { service, tab } = setup({
      rows: [buildRow('a'), buildRow('b')],
      evaluate,
    });
    const started = await service.startRun({
      workspaceId: 'ws',
      projectId: 'project',
      tab: 'people',
      previewId: 'preview-1',
    });

    await service.processChunk(started.runId);

    const written = (
      tab.writeOtherFields.mock.calls as unknown as Array<
        [{ valuesByRowId: Map<string, Record<string, unknown>> }]
      >
    )[0][0].valuesByRowId;
    const finished = await service.getRun(started.runId);

    expect(written.get('a')).toMatchObject({
      isCeo: true,
      aiColumns: { isCeo: { status: 'ok' } },
    });
    expect(written.get('b')).not.toHaveProperty('isCeo');
    expect(written.get('b')).toMatchObject({
      aiColumns: { isCeo: { status: 'failed', error: 'timeout' } },
    });
    expect(finished).toMatchObject({
      status: 'completed',
      answered: 1,
      failed: 1,
      done: 2,
    });
  });

  it('should stop the run when every row fails because credits are exhausted', async () => {
    const evaluate = jest.fn(async (chunkRows: OutreachTabRow[]) => ({
      results: chunkRows.map((row) => ({
        id: row.id,
        name: row.name,
        status: 'failed',
        values: {},
        error: 'OpenAI credits are exhausted (credit_balance_exhausted).',
      })),
      usage: {
        engine: 'openai',
        model: 'gpt-6-luna',
        calls: 0,
        webSearchCalls: 0,
        inputTokens: 0,
        outputTokens: 0,
        estimatedCostUsd: 0,
        durationMs: 1,
      },
    }));
    const { service, queue } = setup({
      rows: [buildRow('a'), buildRow('b')],
      evaluate,
    });
    const started = await service.startRun({
      workspaceId: 'ws',
      projectId: 'project',
      tab: 'people',
      previewId: 'preview-1',
    });

    await service.processChunk(started.runId);

    const finished = await service.getRun(started.runId);

    expect(finished?.status).toBe('failed');
    expect(finished?.error).toContain('credit_balance_exhausted');
    expect(queue.add).toHaveBeenCalledTimes(1);
  });

  it('should refuse to start a second column while one is running for the project', async () => {
    const { service } = setup({ rows: [buildRow('a')] });

    await service.startRun({
      workspaceId: 'ws',
      projectId: 'project',
      tab: 'people',
      previewId: 'preview-1',
    });

    await expect(
      service.startRun({
        workspaceId: 'ws',
        projectId: 'project',
        tab: 'people',
        previewId: 'preview-1',
      }),
    ).rejects.toThrow('already running');
  });

  it('should let a new run replace one that stopped moving (lost job)', async () => {
    const { service, queue, store } = setup({ rows: [buildRow('a')] });
    const first = await service.startRun({
      workspaceId: 'ws',
      projectId: 'project',
      tab: 'people',
      previewId: 'preview-1',
    });
    const key = `outreach-ai-column-run:${first.runId}`;
    const saved = store.get(key) as Record<string, unknown>;

    // the worker restarted: nothing has moved for ten minutes
    store.set(key, {
      ...saved,
      startedAt: new Date(Date.now() - 10 * 60 * 1000).toISOString(),
      updatedAt: new Date(Date.now() - 10 * 60 * 1000).toISOString(),
    });

    const second = await service.startRun({
      workspaceId: 'ws',
      projectId: 'project',
      tab: 'people',
      previewId: 'preview-1',
    });

    expect(second.runId).not.toBe(first.runId);
    expect(queue.add).toHaveBeenCalledTimes(2);
    expect((await service.getRun(first.runId))?.status).toBe('failed');
    expect((await service.getRun(first.runId))?.error).toContain('Stalled');
  });

  it('should cancel a stalled run straight away', async () => {
    const { service, store } = setup({ rows: [buildRow('a')] });
    const started = await service.startRun({
      workspaceId: 'ws',
      projectId: 'project',
      tab: 'people',
      previewId: 'preview-1',
    });
    const key = `outreach-ai-column-run:${started.runId}`;

    store.set(key, {
      ...(store.get(key) as Record<string, unknown>),
      status: 'running',
      updatedAt: new Date(Date.now() - 10 * 60 * 1000).toISOString(),
    });

    expect((await service.cancelRun(started.runId))?.status).toBe('cancelled');
  });

  it('should cancel an active queued run for a project by projectId', async () => {
    const { service } = setup({ rows: [buildRow('a'), buildRow('b')] });
    const started = await service.startRun({
      workspaceId: 'ws',
      projectId: 'project',
      tab: 'people',
      previewId: 'preview-1',
    });

    const cancelled = await service.cancelActiveRunForProject({
      workspaceId: 'ws',
      projectId: 'project',
    });

    expect(cancelled?.runId).toBe(started.runId);
    expect(cancelled?.status).toBe('cancelled');
    expect(
      await service.cancelActiveRunForProject({
        workspaceId: 'ws',
        projectId: 'project',
      }),
    ).toBeUndefined();
  });

  it('should end the run as failed, not leave it running, when a chunk throws', async () => {
    const { service, tab } = setup({ rows: [buildRow('a')] });
    const started = await service.startRun({
      workspaceId: 'ws',
      projectId: 'project',
      tab: 'people',
      previewId: 'preview-1',
    });

    tab.writeOtherFields.mockRejectedValueOnce(
      new Error('invalid input syntax for type uuid'),
    );
    await service.processChunk(started.runId);

    const finished = await service.getRun(started.runId);

    expect(finished?.status).toBe('failed');
    expect(finished?.error).toContain('invalid input syntax');
  });

  it('should run only the rows the preview covered when no row ids are passed', async () => {
    const { service } = setup({
      rows: [buildRow('a'), buildRow('b'), buildRow('c')],
      previewRowIds: ['b'],
    });

    const state = await service.startRun({
      workspaceId: 'ws',
      projectId: 'project',
      tab: 'people',
      previewId: 'preview-1',
    });

    expect(state.units.flat()).toEqual(['b']);
  });

  it('should run only the people who passed when rowScope is passed', async () => {
    const rows = [
      buildRow('a', { fitmentOutcome: 'pass' }),
      buildRow('b', { fitmentOutcome: 'fail' }),
      buildRow('c'),
      buildRow('d', { fitmentOutcome: 'pass' }),
    ];
    const input = {
      workspaceId: 'ws',
      projectId: 'project',
      tab: 'people' as const,
      previewId: 'preview-1',
      rowScope: 'passed' as const,
    };

    const everyPass = await setup({ rows }).service.startRun(input);
    const withinGroup = await setup({ rows }).service.startRun({
      ...input,
      rowIds: ['a', 'b'],
    });

    expect(everyPass.units.flat()).toEqual(['a', 'd']);
    expect(withinGroup.units.flat()).toEqual(['a']);
    await expect(
      setup({ rows: [buildRow('b')] }).service.startRun(input),
    ).rejects.toThrow('has passed yet');
  });

  it('should take rows never tried before rows that failed', async () => {
    const { service } = setup({
      rows: [
        buildRow('a', { aiColumns: { isCeo: { status: 'failed' } } }),
        buildRow('b'),
      ],
    });

    const state = await service.startRun({
      workspaceId: 'ws',
      projectId: 'project',
      tab: 'people',
      previewId: 'preview-1',
      rowLimit: 1,
    });

    expect(state.units.flat()).toEqual(['b']);
  });

  describe('deciding the course after failures', () => {
    // Every row fails until the column's model is changed
    const failUntilModelChanges = () =>
      jest.fn(
        async (
          chunkRows: OutreachTabRow[],
          _tab: string,
          filter: typeof FILTER,
        ) => ({
          results: chunkRows.map((row) => ({
            id: row.id,
            name: row.name,
            ...(filter.selectedModel === FILTER.selectedModel
              ? { status: 'failed', values: {}, error: 'No answer' }
              : { status: 'answered', values: { isCeo: true } }),
          })),
          usage: { estimatedCostUsd: 0.001 },
        }),
      );
    const rows = Array.from({ length: 30 }, (_, index) =>
      buildRow(`p${index}`),
    );
    const start = async (course: { choice: string; probability: number }) => {
      const context = setup({
        rows,
        evaluate: failUntilModelChanges(),
        course,
      });
      const { runId } = await context.service.startRun({
        workspaceId: 'ws',
        projectId: 'project',
        tab: 'people',
        previewId: 'preview-1',
      });

      await context.service.processChunk(runId);

      return { ...context, runId };
    };

    it('should ask the failed and remaining rows with the other model', async () => {
      const { service, runId } = await start({
        choice: 'change_model',
        probability: 0.9,
      });

      expect(await service.getRun(runId)).toMatchObject({
        status: 'running',
        done: 0,
        failed: 0,
      });

      await service.processChunk(runId);
      await service.processChunk(runId);

      const finished = await service.getRun(runId);

      expect(finished).toMatchObject({
        status: 'completed',
        done: 30,
        answered: 30,
        failed: 0,
      });
      expect(finished?.note).toContain('Changed from decisions to');
    });

    it('should end the run and free the project when told to stop', async () => {
      const { service, runId, queue } = await start({
        choice: 'stop',
        probability: 0.9,
      });
      const stopped = await service.getRun(runId);

      expect(stopped?.status).toBe('failed');
      expect(stopped?.error).toContain('20 of 20 rows got no answer');
      expect(queue.add).toHaveBeenCalledTimes(1);
      expect(await service.getActiveRun('ws', 'project')).toBeUndefined();
    });

    it('should carry on when the decision is uncertain', async () => {
      const { service, runId, queue } = await start({
        choice: 'stop',
        probability: 0.5,
      });

      expect((await service.getRun(runId))?.status).toBe('running');
      expect(queue.add).toHaveBeenCalledTimes(2);
    });

    it('should not ask when every row is answered', async () => {
      const { service, evaluateDecision } = setup({
        rows: [buildRow('a')],
        course: { choice: 'stop', probability: 0.9 },
      });
      const { runId } = await service.startRun({
        workspaceId: 'ws',
        projectId: 'project',
        tab: 'people',
        previewId: 'preview-1',
      });

      await service.processChunk(runId);

      expect(evaluateDecision).not.toHaveBeenCalled();
    });
  });

  describe('judge mode', () => {
    const ids = Array.from({ length: 150 }, (_, index) => `p${index}`);
    const startJudge = (service: OutreachAiColumnRunService) =>
      service.startJudgeForSelection({
        workspaceId: 'ws',
        projectId: 'project',
        rowIds: ids,
        savePassesToCrm: false,
      });

    it('should judge the selection in chunks of 100 and finish', async () => {
      const judgeChunk = jest.fn(
        async ({ rowIds }: { rowIds: string[]; savePassesToCrm: boolean }) => ({
          judged: rowIds.length,
          notJudged: 0,
          newlyPassed: 1,
          lostPass: 0,
          newlyPassedPeople: [`${rowIds[0]} | CEO | Acme`],
        }),
      );
      const { service, queue, realtime } = setup({ rows: [], judgeChunk });
      const started = await startJudge(service);

      expect(queue.add).toHaveBeenCalledTimes(1);

      await service.processChunk(started.runId);
      expect(judgeChunk.mock.calls[0][0].rowIds).toHaveLength(100);
      expect(judgeChunk.mock.calls[0][0].savePassesToCrm).toBe(false);
      expect((await service.getRun(started.runId))?.status).toBe('running');

      await service.processChunk(started.runId);
      expect(judgeChunk.mock.calls[1][0].rowIds).toEqual(ids.slice(100));

      const finished = await service.getRun(started.runId);

      expect(finished?.status).toBe('completed');
      expect(finished?.done).toBe(150);
      expect(finished?.judge?.newlyPassed).toBe(2);
      expect(finished?.judge?.newlyPassedPeople).toEqual([
        'p0 | CEO | Acme',
        'p100 | CEO | Acme',
      ]);
      expect(realtime.notifyAiColumnProgress).toHaveBeenLastCalledWith(
        'project',
        expect.objectContaining({ kind: 'judge', label: 'Judging' }),
      );
    });

    it('should not judge another chunk when stopped while a chunk runs', async () => {
      let stop: () => Promise<unknown> = async () => undefined;
      const judgeChunk = jest.fn(async ({ rowIds }: { rowIds: string[] }) => {
        // Stop arrives while the model is still answering this chunk
        await stop();

        return {
          judged: rowIds.length,
          notJudged: 0,
          newlyPassed: 0,
          lostPass: 1,
          newlyPassedPeople: [],
        };
      });
      const { service, queue } = setup({ rows: [], judgeChunk });
      const started = await startJudge(service);

      stop = () => service.cancelRun(started.runId);
      await service.processChunk(started.runId);

      const stopped = await service.getRun(started.runId);

      expect(stopped?.status).toBe('cancelled');
      expect(stopped?.done).toBe(100);
      expect(stopped?.judge?.lostPass).toBe(1);
      expect(queue.add).toHaveBeenCalledTimes(1);

      await service.processChunk(started.runId);
      expect(judgeChunk).toHaveBeenCalledTimes(1);
    });

    it('should stop when a whole chunk gets no verdict', async () => {
      const judgeChunk = jest.fn(async ({ rowIds }: { rowIds: string[] }) => ({
        judged: 0,
        notJudged: rowIds.length,
        newlyPassed: 0,
        lostPass: 0,
        newlyPassedPeople: [],
      }));
      const { service } = setup({ rows: [], judgeChunk });
      const started = await startJudge(service);

      await service.processChunk(started.runId);

      const finished = await service.getRun(started.runId);

      expect(finished?.status).toBe('failed');
      expect(finished?.error).toContain('model provider');
    });

    it('should fail when the project has no requirement', async () => {
      const judgeChunk = jest.fn(async () => undefined);
      const { service } = setup({ rows: [], judgeChunk });
      const started = await startJudge(service);

      await service.processChunk(started.runId);

      expect((await service.getRun(started.runId))?.error).toContain(
        'no requirement',
      );
    });

    it('should refuse to start while another run is active', async () => {
      const { service } = setup({ rows: [buildRow('a')] });

      await service.startRun({
        workspaceId: 'ws',
        projectId: 'project',
        tab: 'people',
        previewId: 'preview-1',
      });

      await expect(startJudge(service)).rejects.toThrow('already running');
    });
  });
});
