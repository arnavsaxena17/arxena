import {
  SourcingLedgerService,
  trimLedgerEvents,
} from 'src/engine/core-modules/outreach-command/services/sourcing-ledger.service';
import { type SourcingLedgerEvent } from 'src/engine/core-modules/outreach-command/utils/sourcing-ledger.util';

const stop = (because: string): SourcingLedgerEvent => ({
  kind: 'stop',
  at: 't',
  target: 10,
  qualified: 1,
  because,
});

const buildCache = () => {
  const store = new Map<string, unknown>();

  return {
    get: jest.fn(async (key: string) => store.get(key)),
    expire: jest.fn(async () => true),
    acquireLock: jest.fn(async () => true),
    releaseLock: jest.fn(async () => undefined),
    set: jest.fn(async (key: string, value: unknown) => {
      // A slow write, so an unqueued second append would read stale data
      // (timers are faked in this suite, so yield through the microtask queue)
      for (let tick = 0; tick < 10; tick += 1) {
        await Promise.resolve();
      }

      store.set(key, value);
    }),
  };
};

const becauseOf = (event: SourcingLedgerEvent): string =>
  event.kind === 'stop' ? event.because : '';

describe('SourcingLedgerService', () => {
  it('should add another copy of the events once, in time order', async () => {
    const service = new SourcingLedgerService(buildCache() as never);
    const at = (time: string, because: string): SourcingLedgerEvent => ({
      ...stop(because),
      at: time,
    });

    await service.append('w', 'p', at('3', 'ours'));
    await service.append('w', 'p', at('2', 'both'));
    await service.merge('w', 'p', [at('1', 'theirs'), at('2', 'both')]);

    expect((await service.read('w', 'p')).map(becauseOf)).toEqual([
      'theirs',
      'both',
      'ours',
    ]);
  });

  it('should keep every event when appends overlap', async () => {
    const service = new SourcingLedgerService(buildCache() as never);

    await Promise.all([
      service.append('w', 'p', stop('one')),
      service.append('w', 'p', stop('two')),
      service.append('w', 'p', stop('three')),
    ]);

    expect((await service.read('w', 'p')).map(becauseOf)).toEqual([
      'one',
      'two',
      'three',
    ]);
  });

  it('should not write the ledger back when it is only read', async () => {
    const cache = buildCache();
    const service = new SourcingLedgerService(cache as never);

    await service.append('w', 'p', stop('one'));
    cache.set.mockClear();
    await service.read('w', 'p');

    expect(cache.set).not.toHaveBeenCalled();
    expect(cache.expire).toHaveBeenCalled();
  });

  it('should keep a ledger per project', async () => {
    const service = new SourcingLedgerService(buildCache() as never);

    await service.append('w', 'p1', stop('a'));

    expect(await service.read('w', 'p2')).toEqual([]);
  });

  it('should not throw when the cache fails', async () => {
    const service = new SourcingLedgerService({
      get: jest.fn(async () => {
        throw new Error('redis down');
      }),
      set: jest.fn(),
    } as never);

    await expect(service.append('w', 'p', stop('x'))).resolves.toBeUndefined();
  });

  it('should keep only the latest 500 events', async () => {
    const service = new SourcingLedgerService(buildCache() as never);

    for (let index = 0; index < 505; index += 1) {
      await service.append('w', 'p', stop(String(index)));
    }

    const events = await service.read('w', 'p');

    expect(events).toHaveLength(500);
    expect(becauseOf(events[0])).toBe('5');
  });

  it('should drop the oldest searches before any brief or score', () => {
    const search = (query: string) =>
      ({ kind: 'search', query }) as unknown as SourcingLedgerEvent;
    const briefEvent = { kind: 'brief' } as unknown as SourcingLedgerEvent;

    const trimmed = trimLedgerEvents(
      [briefEvent, search('a'), search('b'), search('c')],
      3,
    );

    expect(trimmed.map((event) => event.kind)).toEqual([
      'brief',
      'search',
      'search',
    ]);
    expect(
      trimmed
        .filter((event) => event.kind === 'search')
        .map((event) => (event as unknown as { query: string }).query),
    ).toEqual(['b', 'c']);
  });

  it('should restore the ledger from the S3 copy on a cache miss', async () => {
    const backup = {
      read: jest.fn(async () => [stop('restored')]),
      write: jest.fn(async () => undefined),
    };
    const service = new SourcingLedgerService(
      buildCache() as never,
      backup as never,
    );

    const events = await service.read('w', 'p');

    expect(events.map(becauseOf)).toEqual(['restored']);
    expect(backup.read).toHaveBeenCalledWith('w', 'sourcing-ledger', 'p');
  });

  it('should back each append up to S3', async () => {
    const backup = {
      read: jest.fn(async () => undefined),
      write: jest.fn(async () => undefined),
    };
    const service = new SourcingLedgerService(
      buildCache() as never,
      backup as never,
    );

    await service.append('w', 'p', stop('one'));

    expect(backup.write).toHaveBeenCalledWith('w', 'sourcing-ledger', 'p', [
      stop('one'),
    ]);
  });

  it('should drop idle enrich events before any search that can be resumed', () => {
    const enrich = (savedToCrm: string[], resdexCredits = 0) =>
      ({
        kind: 'enrich',
        at: '2026-12-21T00:00:00.000Z',
        savedToCrm,
        linkedinFetched: [],
        naukriOpened: [],
        resdexCredits,
        pending: ['waiting'],
      }) as SourcingLedgerEvent;
    const search = { kind: 'search', queryId: 'q1' } as SourcingLedgerEvent;
    const paid = enrich([], 11);
    const latest = enrich([]);

    expect(
      trimLedgerEvents([paid, search, enrich([]), enrich([]), latest], 3),
    ).toEqual([paid, search, latest]);
  });
});
