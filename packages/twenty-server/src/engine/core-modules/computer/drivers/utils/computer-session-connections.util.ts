import { type Sandbox } from '@e2b/desktop';

import { isDefined } from 'twenty-shared/utils';

type SessionConnection = { sandbox: Sandbox; refreshedAt: number };

// Open desktop connections by session. A connection is only handed out in the
// first half of the desktop's lifetime: past that it may be about to pause, and
// the full lookup, which resumes a paused desktop, must run instead.
export class ComputerSessionConnections {
  private readonly connections = new Map<string, SessionConnection>();

  constructor(private readonly aliveTimeoutMs: number) {}

  get(sessionId: string): Sandbox | undefined {
    const connection = this.connections.get(sessionId);

    return isDefined(connection) && this.isFresh(connection)
      ? connection.sandbox
      : undefined;
  }

  set(sessionId: string, sandbox: Sandbox, refreshedAt: number): void {
    for (const [knownSessionId, connection] of this.connections) {
      if (!this.isFresh(connection)) {
        this.connections.delete(knownSessionId);
      }
    }

    this.connections.set(sessionId, { sandbox, refreshedAt });
  }

  delete(sessionId: string): void {
    this.connections.delete(sessionId);
  }

  private isFresh({ refreshedAt }: SessionConnection): boolean {
    return Date.now() - refreshedAt < this.aliveTimeoutMs / 2;
  }
}
