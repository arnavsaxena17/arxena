import { Injectable } from '@nestjs/common';

import { isDefined } from 'twenty-shared/utils';

import { InjectCacheStorage } from 'src/engine/core-modules/cache-storage/decorators/cache-storage.decorator';
import { CacheStorageService } from 'src/engine/core-modules/cache-storage/services/cache-storage.service';
import { CacheStorageNamespace } from 'src/engine/core-modules/cache-storage/types/cache-storage-namespace.enum';
import { CredentialVaultEntryStatus } from 'src/engine/core-modules/credential-vault/entities/credential-vault-entry.entity';
import { CredentialVaultService } from 'src/engine/core-modules/credential-vault/services/credential-vault.service';
import { type CredentialVaultEntryMetadata } from 'src/engine/core-modules/credential-vault/types/credential-vault.types';

const SELECTION_TTL_MS = 7 * 24 * 60 * 60_000;
const SIGN_IN_TTL_MS = 7 * 24 * 60 * 60_000;

// The id is the vault credential's, so the desktop, the searches and the rows
// of an account all follow the login the recruiter stored
export type NaukriAccount = {
  id: string;
  label: string;
  accountIdentifier: string | null;
};

export type NaukriAccountResolution =
  | { outcome: 'RESOLVED'; account: NaukriAccount }
  // No login stored: the member's own desktop, signed in by hand
  | { outcome: 'NONE' }
  | { outcome: 'AMBIGUOUS'; message: string }
  | { outcome: 'NOT_FOUND'; message: string };

export type NaukriAccountScope = {
  workspaceId: string;
  workspaceMemberId?: string | null;
  threadId?: string | null;
};

const isNaukriEntry = (entry: CredentialVaultEntryMetadata): boolean =>
  /naukri/i.test(entry.service);

const toAccount = (entry: CredentialVaultEntryMetadata): NaukriAccount => ({
  id: entry.id,
  label: entry.label,
  accountIdentifier: entry.accountIdentifier,
});

const describeAccounts = (accounts: NaukriAccount[]): string =>
  accounts
    .map(
      ({ id, label, accountIdentifier }) =>
        `"${label}"${accountIdentifier ? ` (${accountIdentifier})` : ''}: ${id}`,
    )
    .join('; ');

// Which stored Naukri login a login, search or desktop action is for
@Injectable()
export class NaukriAccountService {
  constructor(
    private readonly credentialVaultService: CredentialVaultService,
    @InjectCacheStorage(CacheStorageNamespace.EngineNaukriMfa)
    private readonly cacheStorage: CacheStorageService,
  ) {}

  // The account asked for, else the one this chat uses, else the only one.
  // With several and no choice made it never guesses: a search in the wrong
  // account spends that account's credits.
  async resolve({
    workspaceId,
    workspaceMemberId,
    threadId,
    accountId,
  }: NaukriAccountScope & {
    accountId?: string;
  }): Promise<NaukriAccountResolution> {
    if (!workspaceMemberId) {
      return { outcome: 'NONE' };
    }

    const entries = (
      await this.credentialVaultService.listEntries({
        workspaceId,
        workspaceMemberId,
      })
    ).filter(isNaukriEntry);
    const active = entries.filter(
      (entry) => entry.status === CredentialVaultEntryStatus.ACTIVE,
    );

    if (accountId) {
      const asked = entries.find((entry) => entry.id === accountId);

      return isDefined(asked)
        ? { outcome: 'RESOLVED', account: toAccount(asked) }
        : {
            outcome: 'NOT_FOUND',
            message: `No stored Naukri login has the id ${accountId}. ${
              active.length > 0
                ? `Stored: ${describeAccounts(active.map(toAccount))}.`
                : 'None is stored; ask for one with request_credential.'
            }`,
          };
    }

    const selectedId = threadId
      ? await this.cacheStorage.get<string>(
          this.selectionKey(workspaceId, workspaceMemberId, threadId),
        )
      : undefined;
    const selected = active.find((entry) => entry.id === selectedId);

    if (isDefined(selected)) {
      return { outcome: 'RESOLVED', account: toAccount(selected) };
    }

    // The member's own logins come before the workspace's shared ones
    const own = active.filter((entry) => !entry.isShared);
    const candidates = own.length > 0 ? own : active;
    const [first] = candidates;

    if (!isDefined(first)) {
      return { outcome: 'NONE' };
    }

    if (candidates.length > 1) {
      return {
        outcome: 'AMBIGUOUS',
        message: `Several Naukri logins are stored: ${describeAccounts(active.map(toAccount))}. Ask the recruiter which one to use, then pass its id as naukriAccountId (credentialId for start_naukri_mfa_login).`,
      };
    }

    return { outcome: 'RESOLVED', account: toAccount(first) };
  }

  // The account later calls in this chat use when they name none
  async select({
    workspaceId,
    workspaceMemberId,
    threadId,
    accountId,
  }: NaukriAccountScope & { accountId: string }): Promise<void> {
    if (!workspaceMemberId || !threadId) {
      return;
    }

    await this.cacheStorage.set(
      this.selectionKey(workspaceId, workspaceMemberId, threadId),
      accountId,
      SELECTION_TTL_MS,
    );
  }

  async selectedAccountId({
    workspaceId,
    workspaceMemberId,
    threadId,
  }: NaukriAccountScope): Promise<string | undefined> {
    return workspaceMemberId && threadId
      ? this.cacheStorage.get<string>(
          this.selectionKey(workspaceId, workspaceMemberId, threadId),
        )
      : undefined;
  }

  async markSignedIn(sessionId: string): Promise<void> {
    await this.cacheStorage.set(
      this.signInKey(sessionId),
      new Date().toISOString(),
      SIGN_IN_TTL_MS,
    );
  }

  async markSignedOut(sessionId: string): Promise<void> {
    await this.cacheStorage.del(this.signInKey(sessionId));
  }

  // When the account last signed in, until Naukri is seen logged out. Only
  // what the server saw: the session may have expired since.
  async signedInAt(sessionId: string): Promise<string | undefined> {
    return this.cacheStorage.get<string>(this.signInKey(sessionId));
  }

  private selectionKey(
    workspaceId: string,
    workspaceMemberId: string,
    threadId: string,
  ): string {
    return `account:${workspaceId}:${workspaceMemberId}:${threadId}`;
  }

  private signInKey(sessionId: string): string {
    return `signed-in:${sessionId}`;
  }
}
