import { Injectable } from '@nestjs/common';

import { InjectCacheStorage } from 'src/engine/core-modules/cache-storage/decorators/cache-storage.decorator';
import { CacheStorageService } from 'src/engine/core-modules/cache-storage/services/cache-storage.service';
import { CacheStorageNamespace } from 'src/engine/core-modules/cache-storage/types/cache-storage-namespace.enum';
import { OutreachProjectCacheBackupService } from 'src/engine/core-modules/outreach-command/services/outreach-project-cache-backup.service';
import { type SourcingLedgerEvent } from 'src/engine/core-modules/outreach-command/utils/sourcing-ledger.util';

// Paid sources keep a list 30 days; the ledger that explains it lives as long
const LEDGER_TTL_MS = 30 * 24 * 60 * 60 * 1000;
// Room for a run's checkpoints next to the brief and the scoring events.
// A sourcing search records one search event per page, so the oldest
// searches are dropped first: a brief or a score must never age out.
const MAX_EVENTS = 500;
// The server and the worker both append
const LOCK_TTL_MS = 10_000;
const LOCK_RETRY_MS = 50;
const LOCK_MAX_ATTEMPTS = 100;

export const trimLedgerEvents = (
  events: SourcingLedgerEvent[],
  max: number = MAX_EVENTS,
): SourcingLedgerEvent[] => {
  if (events.length <= max) {
    return events;
  }

  // An enrich event that saved and opened nobody only matters while it is the
  // latest one (it lists who is waiting). They come one a minute, and once
  // pushed every saved search out of the ledger, so none could be resumed.
  const lastEnrich = events.filter((event) => event.kind === 'enrich').at(-1);
  const useful = events.filter(
    (event) =>
      event.kind !== 'enrich' ||
      event === lastEnrich ||
      event.savedToCrm.length +
        event.linkedinFetched.length +
        event.naukriOpened.length +
        event.resdexCredits >
        0,
  );
  let excess = useful.length - max;

  const kept = useful.filter((event) => {
    if (excess > 0 && event.kind === 'search') {
      excess -= 1;

      return false;
    }

    return true;
  });

  // Only searches are dropped first; past that, the oldest of the rest go
  return kept.slice(-max);
};

@Injectable()
export class SourcingLedgerService {
  // Appends to one project's ledger at a time, so two events never overwrite
  // each other
  private readonly queues = new Map<string, Promise<unknown>>();

  constructor(
    @InjectCacheStorage(CacheStorageNamespace.EngineOutreachCommand)
    private readonly cache: CacheStorageService,
    // Optional so the service still works where no backup is wired (tests)
    private readonly backupService?: OutreachProjectCacheBackupService,
  ) {}

  // A lock that never frees must not lose the event, so the append goes ahead
  // once the wait is over
  private async withLock<TResult>(
    key: string,
    write: () => Promise<TResult>,
  ): Promise<TResult> {
    const lockKey = `${key}:lock`;
    let locked = false;

    for (let attempt = 0; attempt < LOCK_MAX_ATTEMPTS && !locked; attempt++) {
      locked = await this.cache.acquireLock(lockKey, LOCK_TTL_MS);

      if (!locked) {
        await new Promise((resolve) => setTimeout(resolve, LOCK_RETRY_MS));
      }
    }

    try {
      return await write();
    } finally {
      if (locked) {
        await this.cache.releaseLock(lockKey).catch(() => undefined);
      }
    }
  }

  private key(workspaceId: string, projectId: string): string {
    return `sourcing-ledger:${workspaceId}:${projectId}`;
  }

  // A run outlives Redis evictions and cache flushes: a miss falls back to the
  // S3 copy, and every read pushes the expiry out so an active run never lapses
  async read(
    workspaceId: string,
    projectId: string,
  ): Promise<SourcingLedgerEvent[]> {
    const key = this.key(workspaceId, projectId);
    const cached = await this.cache.get<SourcingLedgerEvent[]>(key);

    if (cached !== undefined && cached !== null) {
      // Only the expiry moves: writing the value back would undo an append made
      // since it was read
      await this.cache.expire(key, LEDGER_TTL_MS).catch(() => false);

      return cached;
    }

    const restored = await this.backupService?.read<SourcingLedgerEvent[]>(
      workspaceId,
      'sourcing-ledger',
      projectId,
    );

    if (restored === undefined || !Array.isArray(restored)) {
      return [];
    }

    await this.cache.set(key, restored, LEDGER_TTL_MS).catch(() => undefined);

    return restored;
  }

  // Never throws: a ledger that cannot be written must not fail the run it
  // describes
  async append(
    workspaceId: string,
    projectId: string,
    event: SourcingLedgerEvent,
  ): Promise<void> {
    await this.change(workspaceId, projectId, (events) => [...events, event]);
  }

  // Adds another workspace's copy of this project's events, each kept once.
  // The copy's own order stands unless this ledger has events it lacks.
  async merge(
    workspaceId: string,
    projectId: string,
    incoming: SourcingLedgerEvent[],
  ): Promise<void> {
    const known = new Set(incoming.map((event) => JSON.stringify(event)));

    await this.change(workspaceId, projectId, (events) => {
      const own = events.filter((event) => !known.has(JSON.stringify(event)));

      return own.length === 0
        ? incoming
        : [...own, ...incoming].sort((first, second) =>
            first.at.localeCompare(second.at),
          );
    });
  }

  private async change(
    workspaceId: string,
    projectId: string,
    apply: (events: SourcingLedgerEvent[]) => SourcingLedgerEvent[],
  ): Promise<void> {
    const key = this.key(workspaceId, projectId);
    const previous = this.queues.get(key) ?? Promise.resolve();
    const next = previous
      .catch(() => undefined)
      .then(async () => {
        const updated = await this.withLock(key, async () => {
          const events = await this.read(workspaceId, projectId);
          const trimmed = trimLedgerEvents(apply(events));

          await this.cache.set(key, trimmed, LEDGER_TTL_MS);

          return trimmed;
        });

        await this.backupService?.write(
          workspaceId,
          'sourcing-ledger',
          projectId,
          updated,
        );
      })
      .catch(() => undefined);

    this.queues.set(key, next);
    void next.then(() => {
      if (this.queues.get(key) === next) {
        this.queues.delete(key);
      }
    });

    await next;
  }
}
