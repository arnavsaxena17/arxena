import { Injectable } from '@nestjs/common';

import { type Response } from 'express';

import { InjectCacheStorage } from 'src/engine/core-modules/cache-storage/decorators/cache-storage.decorator';
import { CacheStorageService } from 'src/engine/core-modules/cache-storage/services/cache-storage.service';
import { CacheStorageNamespace } from 'src/engine/core-modules/cache-storage/types/cache-storage-namespace.enum';
import {
  PUBLIC_TOKEN_LINK_RATE_LIMIT_MAX,
  PUBLIC_TOKEN_LINK_RATE_LIMIT_WINDOW_MS,
} from 'src/engine/core-modules/public-token-link/constants/public-token-link.constants';
import {
  ThrottlerException,
  ThrottlerExceptionCode,
} from 'src/engine/core-modules/throttler/throttler.exception';

// Shared mechanics for links that are opened without a session: a random
// token whose hash is stored, a TTL, single-use claiming, and per-key rate
// limiting. The vault request link, the Naukri MFA scan page and document
// share links all sit on top of this.
@Injectable()
export class PublicTokenLinkService {
  constructor(
    @InjectCacheStorage(CacheStorageNamespace.EnginePublicTokenLink)
    private readonly cacheStorage: CacheStorageService,
  ) {}

  async assertWithinRateLimit({
    scope,
    key,
  }: {
    scope: string;
    key: string;
  }): Promise<void> {
    const cacheKey = `rate:${scope}:${key}`;

    await this.cacheStorage.setIfAbsent(
      cacheKey,
      0,
      PUBLIC_TOKEN_LINK_RATE_LIMIT_WINDOW_MS,
    );

    const count = await this.cacheStorage.incrBy(cacheKey, 1);

    if (count > PUBLIC_TOKEN_LINK_RATE_LIMIT_MAX) {
      throw new ThrottlerException(
        `Too many attempts for ${scope}`,
        ThrottlerExceptionCode.LIMIT_REACHED,
      );
    }
  }

  // Returns false when another request already claimed this token, so a
  // double-submit cannot write two vault entries.
  async claimSingleUse({
    scope,
    tokenHash,
    ttlMs,
  }: {
    scope: string;
    tokenHash: string;
    ttlMs: number;
  }): Promise<boolean> {
    return this.cacheStorage.setIfAbsent(
      `claim:${scope}:${tokenHash}`,
      true,
      ttlMs,
    );
  }

  async releaseClaim({
    scope,
    tokenHash,
  }: {
    scope: string;
    tokenHash: string;
  }): Promise<void> {
    await this.cacheStorage.del(`claim:${scope}:${tokenHash}`);
  }

  // Pages that render a secret-bearing form must never be cached, framed, or
  // leak the token through a Referer header.
  applyNoStoreHeaders(response: Response): void {
    response.set('Cache-Control', 'no-store');
    response.set('Pragma', 'no-cache');
    response.set('Referrer-Policy', 'no-referrer');
    response.set('X-Content-Type-Options', 'nosniff');
    response.set('X-Frame-Options', 'DENY');
    response.set(
      'Content-Security-Policy',
      "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'",
    );
  }
}
