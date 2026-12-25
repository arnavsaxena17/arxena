import { Injectable } from '@nestjs/common';

import { InjectCacheStorage } from 'src/engine/core-modules/cache-storage/decorators/cache-storage.decorator';
import { CacheStorageService } from 'src/engine/core-modules/cache-storage/services/cache-storage.service';
import { CacheStorageNamespace } from 'src/engine/core-modules/cache-storage/types/cache-storage-namespace.enum';
import { NAUKRI_MFA_TERMINAL_STATUSES } from 'src/engine/core-modules/naukri-mfa/constants/naukri-mfa.constants';
import {
  type NaukriMfaSession,
  type NaukriMfaStatus,
} from 'src/engine/core-modules/naukri-mfa/types/naukri-mfa.types';
import {
  generatePublicToken,
  hashPublicToken,
  isValidPublicTokenFormat,
} from 'src/engine/core-modules/public-token-link/utils/public-token-link.util';

export type CreateNaukriMfaSessionInput = {
  workspaceId: string;
  workspaceMemberId: string | null;
  threadId: string | null;
  naukriAccountId?: string;
  naukriToken: string;
  frames: string[];
  expiresAt: number;
};

export type NaukriMfaSessionLink = {
  shareToken: string;
  expiresAt: number;
};

// The share token is the only thing the recruiter's phone sees. Only its hash
// is stored, so a cache dump cannot be replayed as a scan link.
@Injectable()
export class NaukriMfaSessionService {
  constructor(
    @InjectCacheStorage(CacheStorageNamespace.EngineNaukriMfa)
    private readonly cacheStorage: CacheStorageService,
  ) {}

  async create(
    input: CreateNaukriMfaSessionInput,
  ): Promise<NaukriMfaSessionLink> {
    const shareToken = generatePublicToken();
    const tokenHash = hashPublicToken(shareToken);
    const now = Date.now();
    const expiresAt = input.expiresAt;
    const ttlMs = Math.max(expiresAt - now, 1_000) + 60_000;

    const session: NaukriMfaSession = {
      workspaceId: input.workspaceId,
      workspaceMemberId: input.workspaceMemberId,
      threadId: input.threadId,
      ...(input.naukriAccountId !== undefined && {
        naukriAccountId: input.naukriAccountId,
      }),
      naukriToken: input.naukriToken,
      frames: input.frames,
      status: 'PENDING',
      createdAt: now,
      expiresAt,
    };

    await this.cacheStorage.set(this.sessionKey(tokenHash), session, ttlMs);

    if (input.threadId) {
      await this.cacheStorage.set(
        this.threadKey(input.workspaceId, input.threadId),
        tokenHash,
        ttlMs,
      );
    }

    return { shareToken, expiresAt };
  }

  async get(shareToken: string): Promise<NaukriMfaSession | null> {
    if (!isValidPublicTokenFormat(shareToken)) {
      return null;
    }

    return this.getByHash(hashPublicToken(shareToken));
  }

  async getByHash(tokenHash: string): Promise<NaukriMfaSession | null> {
    const session = await this.cacheStorage.get<NaukriMfaSession>(
      this.sessionKey(tokenHash),
    );

    if (!session) {
      return null;
    }

    if (session.expiresAt <= Date.now() && session.status === 'PENDING') {
      return { ...session, status: 'EXPIRED' };
    }

    return session;
  }

  // The check tool is called without a token, so the thread remembers the
  // latest session it started.
  async getLatestForThread({
    workspaceId,
    threadId,
  }: {
    workspaceId: string;
    threadId: string;
  }): Promise<{ tokenHash: string; session: NaukriMfaSession } | null> {
    const tokenHash = await this.cacheStorage.get<string>(
      this.threadKey(workspaceId, threadId),
    );

    if (!tokenHash) {
      return null;
    }

    const session = await this.getByHash(tokenHash);

    return session ? { tokenHash, session } : null;
  }

  async updateStatus({
    tokenHash,
    status,
    loginUrl,
    secureToken,
    companyId,
    userId,
    username,
  }: {
    tokenHash: string;
    status: NaukriMfaStatus;
    loginUrl?: string;
    secureToken?: string;
    companyId?: string;
    userId?: string;
    username?: string;
  }): Promise<NaukriMfaSession | null> {
    const session = await this.getByHash(tokenHash);

    if (!session) {
      return null;
    }

    // A terminal status is final; a late poll must not flip SUCCESS back to
    // PENDING or overwrite the login URL.
    if (NAUKRI_MFA_TERMINAL_STATUSES.has(session.status)) {
      return session;
    }

    const updated: NaukriMfaSession = {
      ...session,
      status,
      ...(loginUrl ? { loginUrl } : {}),
      ...(secureToken ? { secureToken } : {}),
      ...(companyId ? { companyId } : {}),
      ...(userId ? { userId } : {}),
      ...(username ? { username } : {}),
    };

    const ttlMs = Math.max(session.expiresAt - Date.now(), 1_000) + 60_000;

    await this.cacheStorage.set(this.sessionKey(tokenHash), updated, ttlMs);

    return updated;
  }

  async revoke(shareToken: string): Promise<void> {
    if (!isValidPublicTokenFormat(shareToken)) {
      return;
    }

    const tokenHash = hashPublicToken(shareToken);
    const session = await this.getByHash(tokenHash);

    await this.cacheStorage.del(this.sessionKey(tokenHash));

    if (session?.threadId) {
      await this.cacheStorage.del(
        this.threadKey(session.workspaceId, session.threadId),
      );
    }
  }

  private sessionKey(tokenHash: string): string {
    return `session:${tokenHash}`;
  }

  private threadKey(workspaceId: string, threadId: string): string {
    return `thread:${workspaceId}:${threadId}`;
  }
}
