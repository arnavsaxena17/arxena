import { type JudgementOutcome } from 'src/engine/core-modules/judge/judge.service';
import { type OutreachRow } from 'src/engine/core-modules/outreach-command/rows/outreach-rows.types';
import { type SourcingLedgerEvent } from 'src/engine/core-modules/outreach-command/utils/sourcing-ledger.util';
import {
  normalizeToolOutputToTabRows,
  type NormalizedToolOutput,
} from 'src/engine/core-modules/outreach-command/rows/utils/outreach-rows-normalizers.util';
import {
  SourcingService,
  type RunSourcingQueryInput,
} from 'src/engine/core-modules/sourcing/sourcing.service';
import { encodeSourcingCursor } from 'src/engine/core-modules/sourcing/utils/sourcing-cursor.util';
import { isShuttingDown } from 'src/engine/core-modules/sourcing/utils/worker-shutdown.util';
import {
  type SourcingPageReader,
  SourcingQueryRefusedError,
} from 'src/engine/core-modules/sourcing/sources/sourcing-page.type';

jest.mock(
  'src/engine/core-modules/sourcing/utils/worker-shutdown.util',
  () => ({
    isShuttingDown: jest.fn(() => false),
    watchForShutdown: jest.fn(),
  }),
);

// Five distinct people per page
const linkedinItems = (page: number) =>
  Array.from({ length: 5 }, (_, index) => ({
    id: `member-${page}-${index}`,
    name: `Person ${page}-${index}`,
    headline: `CEO at Company ${page}-${index}`,
    location: 'Mumbai',
    public_profile_url: `https://www.linkedin.com/in/person-${page}-${index}`,
    current_positions: [{ role: 'CEO', company: `Company ${page}-${index}` }],
  }));

const brief: SourcingLedgerEvent = {
  kind: 'brief',
  at: '2026-11-27T00:00:00.000Z',
  requestType: 'population',
  target: 10,
  who: 'CEOs in Mumbai',
  criteria: [],
  assumptions: [],
  sources: ['linkedin'],
  threadId: 'thread-1',
  spec: {
    hard: [{ field: 'title', userWords: 'CEO', normalized: ['ceo'] }],
    soft: [],
    exclusions: [],
    normalized: { titles: [], industries: [] },
    target: { count: 10 },
  },
};

// Page 1 qualifies 2 new rows, which meets this target: one page per call
const withTarget = (count: number) =>
  ({
    ...brief,
    target: count,
    spec: { ...(brief as { spec: object }).spec, target: { count } },
  }) as SourcingLedgerEvent;

const smallBrief = withTarget(2);

const outcome = (
  value: JudgementOutcome['outcome'],
  failed: string[] = [],
): JudgementOutcome => ({
  outcome: value,
  score: value === 'pass' ? 1 : 0,
  threshold: 0.6,
  failedMustHaves: failed,
  unknownKeys: [],
  verdicts: {},
  reason: value === 'pass' ? 'CEO' : 'not a CEO',
});

// The reader of the service built last, which run() passes like a tool does
let currentReader: SourcingPageReader;

const buildService = (
  events: SourcingLedgerEvent[] = [smallBrief],
  {
    passOnPage = (page: number) => page === 1,
    lastPage = Number.POSITIVE_INFINITY,
  }: {
    passOnPage?: (page: number) => boolean;
    lastPage?: number;
  } = {},
) => {
  const ledger = {
    read: jest.fn(async () => [...events]),
    append: jest.fn(
      async (_w: string, _p: string, event: SourcingLedgerEvent) => {
        events.push(event);
      },
    ),
  };
  const writeService = {
    write: jest.fn(async ({ rows }: { rows: OutreachRow[] }) => ({
      resultSetId: 'result-set-1',
      written: rows.length,
      total: rows.length,
      // The first row was already on the tab
      newRows: rows.length - 1,
      alreadyOnTab: 1,
      writtenRowIds: rows.map((row) => row.key),
      createdRowIds: rows.slice(1).map((row) => row.key),
      summary: 'written',
    })),
  };
  const budget = {
    check: jest.fn(async () => ({
      allowed: true,
      status: { spentUsd: 0, exhausted: false },
    })),
    getStatus: jest.fn(async () => ({ spentUsd: 0, exhausted: false })),
    recordSpend: jest.fn(async () => undefined),
  };
  const dedupe = {
    findExistingCrmKeys: jest.fn(
      async ({ rows }: { rows: OutreachRow[] }) => new Set([rows[4].key]),
    ),
  };
  let judgedPages = 0;
  // On a passing page the first 3 rows pass; on any other page none do
  const judgeRows = jest.fn(async ({ rows }: { rows: OutreachRow[] }) => {
    judgedPages += 1;
    const passing = passOnPage(judgedPages);
    const results = new Map<string, JudgementOutcome>();

    rows.forEach((row, index) =>
      results.set(
        row.key,
        passing && index < 3
          ? outcome('pass')
          : outcome('fail', ['hard_0_title']),
      ),
    );

    return results;
  });
  const judge = { judgeRows };
  // A fake LinkedIn source over the real LinkedIn normaliser; pages run
  // page-2, page-3 … until lastPage
  const fetchPage = jest.fn(
    async ({ pageToken }: { pageToken?: string | number }) => {
      const page =
        pageToken === undefined ? 1 : Number(String(pageToken).slice(5));

      return {
        normalized: normalizeToolOutputToTabRows(
          'search_linkedin_classic_people',
          { keywords: 'ceo' },
          {
            items: linkedinItems(page),
            config: { params: { category: 'people', keywords: 'ceo' } },
          },
        ) as NormalizedToolOutput,
        providerTotal: 1805,
        ...(page < lastPage && { nextPageToken: `page-${page + 1}` }),
        costUsd: 0,
        variant: 'classic',
      };
    },
  );
  const source: SourcingPageReader = {
    sourceKey: 'linkedin',
    entity: 'people',
    variant: 'classic',
    fetchPage,
  };

  currentReader = source;

  const enrichQueue = { add: jest.fn(async () => undefined) };
  const rubric = { save: jest.fn(async () => null) };
  const service = new SourcingService(
    ledger as never,
    writeService as never,
    budget as never,
    dedupe as never,
    judge as never,
    rubric as never,
    enrichQueue as never,
  );

  return {
    service,
    source,
    ledger,
    writeService,
    dedupe,
    judge,
    fetchPage,
    rubric,
    enrichQueue,
    events,
  };
};

const run = (
  service: SourcingService,
  input: Partial<RunSourcingQueryInput> = {},
) =>
  service.runQuery({
    toolName: 'search_linkedin_classic_people',
    reader: currentReader,
    query: { keywords: 'ceo' },
    want: 5,
    context: {
      workspaceId: 'workspace-1',
      projectId: 'project-1',
      threadId: 'thread-1',
    },
    ...input,
  });

describe('SourcingService.runQuery', () => {
  it('should report dedupe, CRM, judge and progress counts without rows', async () => {
    const { service } = buildService();

    const result = await run(service);

    expect(result.fetched).toBe(5);
    expect(result.newRows).toBe(4);
    expect(result.alreadyOnTab).toBe(1);
    expect(result.alreadyInCrm).toBe(1);
    expect(result.judged).toEqual({ pass: 3, unknown: 0, fail: 2 });
    // Rows 1 and 2 passed and were new; row 0 passed but was already there
    expect(result.qualifiedNew).toBe(2);
    expect(result.precision).toBeCloseTo(0.6);
    expect(result.progress).toEqual({
      target: 2,
      qualified: 2,
      remainingToTarget: 0,
    });
    expect(result.topFailReasons).toEqual(['title: CEO (2 rows)']);
    expect(result).toMatchObject({
      pagesFetched: 1,
      fetchedTotal: 5,
      judgedPassTotal: 3,
      stopReason: 'target_met',
    });
    expect(JSON.stringify(result)).not.toContain('linkedin.com/in');
  });

  it('should stamp verdicts and the CRM match on the tab rows', async () => {
    const { service, writeService } = buildService();

    await run(service);

    const rows = writeService.write.mock.calls[0][0].rows as OutreachRow[];

    expect(rows[0].otherFields?.fitmentOutcome).toBe('pass');
    expect(rows[4].otherFields?.fitmentOutcome).toBe('fail');
    expect(rows[4].otherFields?.inCrm).toBe(true);
  });

  it('should persist the spec-derived rubric onto the project', async () => {
    const { service, rubric } = buildService();

    await run(service);

    expect(rubric.save).toHaveBeenCalledWith(
      expect.objectContaining({
        workspaceId: 'workspace-1',
        projectId: 'project-1',
        criteria: expect.arrayContaining([
          expect.objectContaining({ key: 'hard_0_title', mustHave: true }),
        ]),
      }),
    );
  });

  it('should record the query on the ledger with its fingerprint', async () => {
    const { service, ledger } = buildService();

    await run(service);

    const event = ledger.append.mock.calls[0][2] as Extract<
      SourcingLedgerEvent,
      { kind: 'search' }
    >;

    expect(event).toEqual(
      expect.objectContaining({
        kind: 'search',
        tool: 'linkedin:classic',
        providerTotal: 1805,
        exhausted: false,
        capped: true,
        alreadyInCrm: 1,
        qualifiedNew: 2,
        judged: { pass: 3, unknown: 0, fail: 2 },
      }),
    );
    expect(typeof event.fingerprint).toBe('string');
    // Saved so the query can be restarted later
    expect(typeof event.cursor).toBe('string');
    expect(event.pagesLeft).toBeGreaterThan(0);
  });

  it('should not run or spend on a repeat of the same query and page', async () => {
    const { service, fetchPage } = buildService();

    const first = await run(service);
    const second = await run(service);

    expect(fetchPage).toHaveBeenCalledTimes(1);
    expect(second.repeatOf).toBe(first.queryId);
  });

  it('should read every page of a read-all list past the target and pageless passes', async () => {
    const { service, fetchPage } = buildService(undefined, {
      passOnPage: () => false,
      lastPage: 3,
    });
    const page = fetchPage.getMockImplementation()!;

    fetchPage.mockImplementation(async (request) => ({
      ...(await page(request)),
      readAll: true,
    }));

    const result = await run(service);

    expect(fetchPage).toHaveBeenCalledTimes(3);
    expect(result.stopReason).toBe('exhausted');
  });

  it('should read again a source whose query is the page open in the browser', async () => {
    const { service, fetchPage, source } = buildService();

    // A new Naukri search has the same request as the last one
    source.readsOpenPage = true;

    await run(service);
    const second = await run(service);

    expect(fetchPage).toHaveBeenCalledTimes(2);
    expect(second.repeatOf).toBeUndefined();
  });

  it('should treat the next page as a new query', async () => {
    const { service, fetchPage } = buildService();

    const first = await run(service);
    await run(service, { cursor: first.cursor as string });

    expect(fetchPage).toHaveBeenCalledTimes(2);
    expect(fetchPage.mock.calls[1][0].pageToken).toBe('page-2');
  });

  it('should refuse a source the brief did not pick', async () => {
    const { service, fetchPage } = buildService([
      { ...brief, sources: ['harvest'] } as SourcingLedgerEvent,
    ]);

    const result = await run(service);

    expect(result.error).toContain('was not picked');
    expect(fetchPage).not.toHaveBeenCalled();
  });

  it('should refuse to search when the run has no brief', async () => {
    const { service, fetchPage, judge } = buildService([]);

    const result = await run(service);

    expect(result.error).toContain('No brief is recorded');
    expect(fetchPage).not.toHaveBeenCalled();
    expect(judge.judgeRows).not.toHaveBeenCalled();
  });

  it("should count progress only from this thread's searches", async () => {
    // An earlier chat in the same project already qualified 10 rows
    const earlierThreadSearch: SourcingLedgerEvent = {
      kind: 'search',
      at: '2026-11-27T01:00:00.000Z',
      source: 'linkedin',
      entity: 'people',
      query: 'ceo',
      fetched: 10,
      duplicates: 0,
      newUnique: 10,
      alreadyKnown: 0,
      spentUsd: 0,
      qualifiedNew: 10,
      threadId: 'thread-0',
    };
    const { service } = buildService([smallBrief, earlierThreadSearch]);

    const result = await run(service);

    // This thread has qualified 2, not 12
    expect(result.progress).toEqual({
      target: 2,
      qualified: 2,
      remainingToTarget: 0,
    });
  });

  it('should hand back an opaque cursor and the reachable remainder', async () => {
    const { service } = buildService();

    const result = await run(service);

    expect(typeof result.cursor).toBe('string');
    expect(result.cursor).not.toContain('page-2');
    expect(result.providerTotal).toBe(1805);
    // LinkedIn returns at most 1,000 of the 1,805 matches
    expect(result.fetchableRemaining).toBe(995);
    expect(result.capped).toBe(true);
    expect(result.variant).toBe('classic');
  });

  it('should keep paging while a page has a pass and stop on the first page without one', async () => {
    const { service, fetchPage } = buildService([brief]);

    const result = await run(service);

    expect(fetchPage).toHaveBeenCalledTimes(2);
    expect(result).toMatchObject({
      pagesFetched: 2,
      fetchedTotal: 10,
      judgedPassTotal: 3,
      stopReason: 'no_pass_on_page',
    });
    expect(typeof result.cursor).toBe('string');
    expect(result.pagesLeft).toBeGreaterThan(0);
  });

  it('should report rows without a verdict instead of calling the page a dead end', async () => {
    const { service, judge } = buildService([brief]);
    const judgeRows = judge.judgeRows.getMockImplementation();

    judge.judgeRows.mockImplementation(async (...judgeArguments) => {
      const verdicts =
        (await judgeRows?.(...judgeArguments)) ??
        new Map<string, JudgementOutcome>();

      if (judge.judgeRows.mock.calls.length > 1) {
        verdicts.delete([...verdicts.keys()][0]);
      }

      return verdicts;
    });

    const result = await run(service);

    expect(result).toMatchObject({ stopReason: 'unjudged', unjudged: 1 });
    expect(String(result.unjudgedNote)).toContain('rejudge_project_people');
  });

  it('should stop when the source has no next page', async () => {
    const { service } = buildService([brief], {
      passOnPage: () => true,
      lastPage: 2,
    });

    const result = await run(service);

    expect(result.stopReason).toBe('exhausted');
    expect(result.pagesFetched).toBe(2);
    expect(result.cursor).toBeUndefined();
  });

  it('should stop at the page limit it was given and stay resumable', async () => {
    const { service } = buildService([withTarget(900)], {
      passOnPage: () => true,
    });

    const result = await run(service, { maxPages: 2 });

    expect(result).toMatchObject({ stopReason: 'page_cap', pagesFetched: 2 });
    expect(result.cursor).toBeDefined();
  });

  describe('pages of undecided people', () => {
    const undecidedExceptPage = (passingPage?: number) => {
      const built = buildService([withTarget(900)], { lastPage: 8 });
      let page = 0;

      built.judge.judgeRows.mockImplementation(async ({ rows }) => {
        page += 1;

        return new Map(
          rows.map((row) => [
            row.key,
            outcome(page === passingPage ? 'pass' : 'unknown'),
          ]),
        );
      });

      return built;
    };

    it('should stop after three in a row without a pass and stay resumable', async () => {
      const { service } = undecidedExceptPage();

      const result = await run(service);

      expect(result).toMatchObject({
        stopReason: 'only_undecided',
        pagesFetched: 3,
        advice: { next: 'refine' },
      });
      expect(result.cursor).toBeDefined();
    });

    it('should start counting again after a page with a pass', async () => {
      const { service } = undecidedExceptPage(3);

      const result = await run(service);

      expect(result).toMatchObject({
        stopReason: 'only_undecided',
        pagesFetched: 6,
      });
    });

    it('should read every page the caller asked for', async () => {
      const { service } = undecidedExceptPage();

      const result = await run(service, { maxPages: 5 });

      expect(result).toMatchObject({ stopReason: 'page_cap', pagesFetched: 5 });
    });
  });

  describe('saving passes to the CRM', () => {
    it('should queue passes for saving by default', async () => {
      const { service, enrichQueue } = buildService();

      const result = await run(service);

      expect(enrichQueue.add).toHaveBeenCalledTimes(1);
      expect(result.passesNotSaved).toBeUndefined();
    });

    it('should leave passes on the tab when savePasses is false', async () => {
      const { service, enrichQueue, writeService } = buildService();

      const result = await run(service, { savePasses: false });

      expect(writeService.write).toHaveBeenCalledTimes(1);
      expect(result.judged).toMatchObject({ pass: 3 });
      expect(enrichQueue.add).not.toHaveBeenCalled();
      expect(String(result.passesNotSaved)).toContain('save_people_to_crm');
    });

    it('should keep the setting when the query is resumed', async () => {
      const { service, enrichQueue } = buildService([smallBrief], {
        passOnPage: () => true,
      });
      const first = await run(service, { savePasses: false });

      await run(service, {
        query: undefined,
        resumeQueryId: first.queryId as string,
      });

      expect(enrichQueue.add).not.toHaveBeenCalled();
    });
  });

  it('should read on without a time or page limit up to the row cap', async () => {
    const { service } = buildService([withTarget(900)], {
      passOnPage: () => true,
    });

    const result = await run(service);

    expect(result.stopReason).toBe('row_cap');
    expect(result.fetchedTotal).toBe(1000);
  });

  it('should stop after the current page when the worker is restarting', async () => {
    const { service } = buildService([withTarget(900)], {
      passOnPage: () => true,
    });
    jest.mocked(isShuttingDown).mockReturnValueOnce(true);

    const result = await run(service);

    expect(result).toMatchObject({
      stopReason: 'interrupted',
      pagesFetched: 1,
    });
    expect(typeof result.cursor).toBe('string');
  });

  describe('a search open in the browser', () => {
    const openPage = (options: Parameters<typeof buildService>[1]) => {
      const built = buildService([withTarget(900)], options);

      built.source.readsOpenPage = true;
      const fetchPage = built.fetchPage.getMockImplementation()!;

      built.fetchPage.mockImplementation(async (request) => ({
        ...(await fetchPage(request)),
        variant: 'resdex',
      }));

      return built;
    };

    it('should read on past a page without a pass', async () => {
      const { service } = openPage({ passOnPage: () => false, lastPage: 3 });

      expect(await run(service)).toMatchObject({
        stopReason: 'exhausted',
        pagesFetched: 3,
      });
    });

    it('should name the search by its tier and reason on the ledger', async () => {
      const { service, events } = openPage({ lastPage: 1 });

      await run(service, {
        tier: 'Tiles',
        rationale: 'plant heads, 15-30 yrs',
      });

      expect(events.at(-1)).toMatchObject({
        query: 'Tiles: plant heads, 15-30 yrs',
      });
    });

    it('should stop on a search that was already read, and not on a new one', async () => {
      const { service, writeService } = openPage({ lastPage: 2 });
      const first = await run(service);

      writeService.write.mockImplementation(async ({ rows }) => ({
        resultSetId: 'result-set-2',
        written: rows.length,
        total: rows.length,
        newRows: 0,
        alreadyOnTab: rows.length,
        writtenRowIds: rows.map((row) => row.key),
        createdRowIds: [],
        summary: 'written',
      }));
      const again = await run(service);

      expect(first.stopReason).toBe('exhausted');
      expect(again).toMatchObject({ stopReason: 'repeat', pagesFetched: 1 });
      expect(String(again.stopDetail)).toContain(String(first.queryId));
    });
  });

  it('should resume a saved query by its id', async () => {
    const { service, fetchPage } = buildService();

    const first = await run(service);
    const resumed = await service.runQuery({
      toolName: 'search_linkedin_classic_people',
      reader: currentReader,
      resumeQueryId: first.queryId as string,
      context: {
        workspaceId: 'workspace-1',
        projectId: 'project-1',
        threadId: 'thread-1',
      },
    });

    expect(resumed.error).toBeUndefined();
    expect(fetchPage.mock.calls[1][0].pageToken).toBe('page-2');
  });

  it('should explain a resume id it does not know', async () => {
    const { service } = buildService();

    const result = await service.runQuery({
      toolName: 'search_linkedin_classic_people',
      reader: currentReader,
      resumeQueryId: 'missing',
      context: { workspaceId: 'workspace-1', projectId: 'project-1' },
    });

    expect(result.error).toEqual(expect.stringContaining('missing'));
  });

  it('should return a fixable refusal from the source', async () => {
    const { service, fetchPage } = buildService();

    fetchPage.mockRejectedValueOnce(
      new SourcingQueryRefusedError('No LinkedIn account is connected.'),
    );

    const result = await run(service);

    expect(result).toEqual({
      error: 'No LinkedIn account is connected.',
      refused: true,
    });
  });

  it('should reject a cursor it did not write', async () => {
    const { service, fetchPage } = buildService();

    const result = await run(service, { cursor: 'not-a-cursor' });

    expect(result.error).toContain('cursor');
    expect(fetchPage).not.toHaveBeenCalled();
  });

  it('should refuse to resume a query with another tool and name the right one', async () => {
    const { service, fetchPage } = buildService();
    const first = await run(service);

    const result = await run(service, {
      toolName: 'search_harvest_leads',
      reader: { ...currentReader, sourceKey: 'harvest', variant: undefined },
      query: undefined,
      resumeQueryId: first.queryId as string,
    });

    expect(result.error).toContain('search_linkedin_classic_people');
    expect(fetchPage).toHaveBeenCalledTimes(1);
  });

  it('should resume a cursor saved by run_sourcing_query', async () => {
    const { service, fetchPage } = buildService();

    const result = await run(service, {
      query: undefined,
      cursor: encodeSourcingCursor({
        source: 'linkedin',
        entity: 'people',
        variant: 'classic',
        query: { keywords: 'ceo' },
        pageToken: 'page-3',
        fetchedSoFar: 10,
      }),
    });

    expect(result.error).toBeUndefined();
    expect(fetchPage.mock.calls[0][0].pageToken).toBe('page-3');
  });
});
