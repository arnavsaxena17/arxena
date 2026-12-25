import { Injectable, Logger } from '@nestjs/common';

import { InjectCacheStorage } from 'src/engine/core-modules/cache-storage/decorators/cache-storage.decorator';
import { CacheStorageService } from 'src/engine/core-modules/cache-storage/services/cache-storage.service';
import { CacheStorageNamespace } from 'src/engine/core-modules/cache-storage/types/cache-storage-namespace.enum';
import { CredentialVaultService } from 'src/engine/core-modules/credential-vault/services/credential-vault.service';
import { buildComputerSessionId } from 'src/engine/core-modules/computer/utils/build-computer-session-id.util';
import { NaukriAccountService } from 'src/engine/core-modules/naukri-mfa/services/naukri-account.service';
import { NaukriMfaService } from 'src/engine/core-modules/naukri-mfa/services/naukri-mfa.service';

// One automatic login per account in this window: a login that lands back on
// the login page must not loop
const RELOGIN_COOLDOWN_MS = 3 * 60_000;

export type NaukriReloginResult =
  | { outcome: 'LOGGED_IN' }
  | { outcome: 'MFA_REQUIRED'; scanUrl: string }
  | { outcome: 'FAILED'; message: string };

// An expired Naukri session is logged back in from the stored recruiter
// credential, the way start_naukri_mfa_login does it, so a search does not
// stop on a timeout. Only an MFA prompt needs the recruiter (the QR link).
@Injectable()
export class NaukriSessionGuardService {
  private readonly logger = new Logger(NaukriSessionGuardService.name);

  constructor(
    private readonly credentialVaultService: CredentialVaultService,
    private readonly naukriMfaService: NaukriMfaService,
    private readonly naukriAccountService: NaukriAccountService,
    @InjectCacheStorage(CacheStorageNamespace.EngineNaukriMfa)
    private readonly cache: CacheStorageService,
  ) {}

  async relogin({
    workspaceId,
    workspaceMemberId,
    threadId,
    naukriAccountId,
  }: {
    workspaceId: string;
    workspaceMemberId?: string;
    threadId?: string;
    // The account whose desktop was found logged out; never another one
    naukriAccountId?: string;
  }): Promise<NaukriReloginResult> {
    if (workspaceMemberId === undefined) {
      return { outcome: 'FAILED', message: 'no workspace member for this run' };
    }

    const sessionId = buildComputerSessionId({
      workspaceId,
      workspaceMemberId,
      naukriAccountId,
    });

    if (sessionId !== undefined) {
      await this.naukriAccountService.markSignedOut(sessionId);
    }

    if (naukriAccountId === undefined) {
      return {
        outcome: 'FAILED',
        message: 'no Naukri login is stored in the credential vault',
      };
    }

    const cooldownKey = `naukri-relogin:${sessionId}`;

    if ((await this.cache.get<string>(cooldownKey)) !== undefined) {
      return {
        outcome: 'FAILED',
        message: 'an automatic login already ran in the last few minutes',
      };
    }

    await this.cache.set(cooldownKey, 'tried', RELOGIN_COOLDOWN_MS);

    const resolved = await this.credentialVaultService
      .resolvePayload({
        workspaceId,
        workspaceMemberId,
        credentialId: naukriAccountId,
      })
      .catch(() => null);
    const username = resolved?.payload.username;
    const password = resolved?.payload.password;

    if (!username || !password) {
      return {
        outcome: 'FAILED',
        message: 'no Naukri login is stored in the credential vault',
      };
    }

    const login = await this.naukriMfaService.startLogin({
      workspaceId,
      workspaceMemberId,
      threadId: threadId ?? null,
      naukriAccountId,
      username,
      password,
    });

    if (login.outcome === 'MFA_REQUIRED') {
      return { outcome: 'MFA_REQUIRED', scanUrl: login.scanUrl };
    }

    if (login.outcome === 'OTP_REQUIRED') {
      return {
        outcome: 'FAILED',
        message:
          'Naukri asks for an OTP: run start_naukri_mfa_login with the recruiter',
      };
    }

    if (login.outcome === 'FAILED') {
      return { outcome: 'FAILED', message: login.message };
    }

    if (login.loginUrl === undefined) {
      return {
        outcome: 'FAILED',
        message: 'Naukri approved the login without a portal URL',
      };
    }

    const opened = await this.naukriMfaService.openLoginUrlInSandbox({
      workspaceId,
      workspaceMemberId,
      naukriAccountId,
      loginUrl: login.loginUrl,
    });

    if (!opened.opened) {
      return {
        outcome: 'FAILED',
        message: `logged in, but the portal did not open (${opened.error ?? 'open failed'})`,
      };
    }

    this.logger.log(`Naukri session restored for member ${workspaceMemberId}`);

    return { outcome: 'LOGGED_IN' };
  }
}
