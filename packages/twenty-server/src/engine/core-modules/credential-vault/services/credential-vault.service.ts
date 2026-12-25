import { Injectable, Logger, Optional } from '@nestjs/common';

import { IsNull } from 'typeorm';

import {
  CredentialVaultEntryEntity,
  CredentialVaultEntryKind,
  CredentialVaultEntryStatus,
} from 'src/engine/core-modules/credential-vault/entities/credential-vault-entry.entity';
import {
  type CredentialVaultEntryMetadata,
  type CredentialVaultPayload,
  deriveAccountIdentifier,
} from 'src/engine/core-modules/credential-vault/types/credential-vault.types';
import { type PlaintextString } from 'src/engine/core-modules/secret-encryption/branded-strings';
import { SecretEncryptionService } from 'src/engine/core-modules/secret-encryption/secret-encryption.service';
import { EventLogEmitterService } from 'src/engine/core-modules/event-logs/emit/event-log-emitter.service';
import { CREDENTIAL_VAULT_EVENT } from 'src/engine/core-modules/event-logs/emit/events/workspace-event/credential-vault/credential-vault-event';
import { InjectWorkspaceScopedRepository } from 'src/engine/twenty-orm/workspace-scoped-repository/inject-workspace-scoped-repository.decorator';
import { WorkspaceScopedRepository } from 'src/engine/twenty-orm/workspace-scoped-repository/workspace-scoped-repository';

export type CreateCredentialVaultEntryInput = {
  workspaceId: string;
  workspaceMemberId: string | null;
  service: string;
  label: string;
  kind: CredentialVaultEntryKind;
  payload: CredentialVaultPayload;
  accountIdentifier?: string | null;
  expiresAt?: Date | null;
};

@Injectable()
export class CredentialVaultService {
  private readonly logger = new Logger(CredentialVaultService.name);

  constructor(
    private readonly secretEncryptionService: SecretEncryptionService,
    @InjectWorkspaceScopedRepository(CredentialVaultEntryEntity)
    private readonly entryRepository: WorkspaceScopedRepository<CredentialVaultEntryEntity>,
    @Optional()
    private readonly eventLogEmitterService?: EventLogEmitterService,
  ) {}

  async listEntries({
    workspaceId,
    workspaceMemberId,
  }: {
    workspaceId: string;
    workspaceMemberId: string;
  }): Promise<CredentialVaultEntryMetadata[]> {
    const entries = await this.entryRepository.find(workspaceId, {
      where: [{ workspaceMemberId }, { workspaceMemberId: IsNull() }],
      order: { updatedAt: 'DESC' },
    });

    return entries.map((entry) => this.toMetadata(entry));
  }

  async getEntryMetadata({
    workspaceId,
    workspaceMemberId,
    credentialId,
  }: {
    workspaceId: string;
    workspaceMemberId: string;
    credentialId: string;
  }): Promise<CredentialVaultEntryMetadata | null> {
    const entry = await this.findAccessibleEntry({
      workspaceId,
      workspaceMemberId,
      credentialId,
    });

    return entry ? this.toMetadata(entry) : null;
  }

  // Replaces an existing active entry with the same owner + service + label so
  // re-authenticating does not pile up stale rows.
  async upsertEntry(
    input: CreateCredentialVaultEntryInput,
  ): Promise<CredentialVaultEntryEntity> {
    const accountIdentifier =
      input.accountIdentifier ?? deriveAccountIdentifier(input.payload);
    const findByLabel = (label: string) =>
      this.entryRepository.findOneBy(input.workspaceId, {
        workspaceMemberId: input.workspaceMemberId ?? IsNull(),
        service: input.service,
        label,
      });
    let label = input.label;
    let existing = await findByLabel(label);

    // A member can hold several Naukri accounts. A different username under a
    // label already used is another account, not a new password for the first.
    if (
      existing?.accountIdentifier &&
      accountIdentifier &&
      /naukri/i.test(input.service) &&
      existing.accountIdentifier.toLowerCase() !==
        accountIdentifier.toLowerCase()
    ) {
      label = `${input.label.slice(0, 120)} (${accountIdentifier.slice(0, 120)})`;
      existing = await findByLabel(label);
    }

    const encryptedPayload = this.encryptPayload(
      input.payload,
      input.workspaceId,
    );

    if (existing) {
      await this.entryRepository.update(
        input.workspaceId,
        { id: existing.id },
        {
          encryptedPayload,
          kind: input.kind,
          accountIdentifier,
          status: CredentialVaultEntryStatus.ACTIVE,
          expiresAt: input.expiresAt ?? null,
          lastValidatedAt: new Date(),
        },
      );

      const updated = await this.entryRepository.findOneBy(input.workspaceId, {
        id: existing.id,
      });

      if (!updated) {
        throw new Error(
          'CredentialVaultService.upsertEntry: failed to reload updated entry',
        );
      }

      this.emitVaultEvent({
        workspaceId: input.workspaceId,
        action: 'CREATED',
        service: input.service,
        credentialId: updated.id,
      });

      return updated;
    }

    const created = await this.entryRepository.save(input.workspaceId, {
      workspaceMemberId: input.workspaceMemberId,
      service: input.service,
      label,
      kind: input.kind,
      encryptedPayload,
      accountIdentifier,
      status: CredentialVaultEntryStatus.ACTIVE,
      expiresAt: input.expiresAt ?? null,
      lastValidatedAt: new Date(),
    });

    this.emitVaultEvent({
      workspaceId: input.workspaceId,
      action: 'CREATED',
      service: input.service,
      credentialId: created.id,
    });

    return created;
  }

  // Resolves the secret for an integration. Callers must never return the
  // payload to the model or to a client.
  async resolvePayload({
    workspaceId,
    workspaceMemberId,
    credentialId,
    service,
  }: {
    workspaceId: string;
    workspaceMemberId: string;
    credentialId?: string;
    service?: string;
  }): Promise<{
    entry: CredentialVaultEntryEntity;
    payload: CredentialVaultPayload;
  } | null> {
    const entry = credentialId
      ? await this.findAccessibleEntry({
          workspaceId,
          workspaceMemberId,
          credentialId,
        })
      : service
        ? await this.findLatestActiveByService({
            workspaceId,
            workspaceMemberId,
            service,
          })
        : null;

    if (!entry) {
      return null;
    }

    return { entry, payload: this.decryptPayload(entry) };
  }

  async markUsed({
    workspaceId,
    credentialId,
  }: {
    workspaceId: string;
    credentialId: string;
  }): Promise<void> {
    await this.entryRepository.update(
      workspaceId,
      { id: credentialId },
      { lastUsedAt: new Date() },
    );

    const entry = await this.entryRepository.findOneBy(workspaceId, {
      id: credentialId,
    });

    if (entry) {
      this.emitVaultEvent({
        workspaceId,
        action: 'USED',
        service: entry.service,
        credentialId,
      });
    }
  }

  async markNeedsReauth({
    workspaceId,
    credentialId,
  }: {
    workspaceId: string;
    credentialId: string;
  }): Promise<void> {
    await this.entryRepository.update(
      workspaceId,
      { id: credentialId },
      { status: CredentialVaultEntryStatus.NEEDS_REAUTH },
    );
  }

  async deleteEntry({
    workspaceId,
    workspaceMemberId,
    credentialId,
  }: {
    workspaceId: string;
    workspaceMemberId: string;
    credentialId: string;
  }): Promise<boolean> {
    const entry = await this.findAccessibleEntry({
      workspaceId,
      workspaceMemberId,
      credentialId,
    });

    if (!entry) {
      return false;
    }

    // Only the owner can remove a personal entry; shared entries are removed
    // by any member who can see them.
    if (
      entry.workspaceMemberId !== null &&
      entry.workspaceMemberId !== workspaceMemberId
    ) {
      return false;
    }

    await this.entryRepository.update(
      workspaceId,
      { id: entry.id },
      { status: CredentialVaultEntryStatus.REVOKED },
    );
    await this.entryRepository.softDelete(workspaceId, { id: entry.id });

    this.logger.log(
      `Credential vault entry removed workspaceId=${workspaceId} credentialId=${entry.id} service=${entry.service}`,
    );

    this.emitVaultEvent({
      workspaceId,
      action: 'DELETED',
      service: entry.service,
      credentialId: entry.id,
    });

    return true;
  }

  private emitVaultEvent({
    workspaceId,
    action,
    service,
    credentialId,
    requestId,
  }: {
    workspaceId: string;
    action: 'CREATED' | 'USED' | 'DELETED' | 'REQUESTED' | 'FAILED';
    service: string;
    credentialId?: string;
    requestId?: string;
  }): void {
    if (!this.eventLogEmitterService?.isEnabled()) {
      return;
    }

    void this.eventLogEmitterService
      .createContext({ workspaceId })
      .insertWorkspaceEvent(CREDENTIAL_VAULT_EVENT, {
        action,
        service,
        ...(credentialId ? { credentialId } : {}),
        ...(requestId ? { requestId } : {}),
      });
  }

  private async findAccessibleEntry({
    workspaceId,
    workspaceMemberId,
    credentialId,
  }: {
    workspaceId: string;
    workspaceMemberId: string;
    credentialId: string;
  }): Promise<CredentialVaultEntryEntity | null> {
    const entry = await this.entryRepository.findOneBy(workspaceId, {
      id: credentialId,
    });

    if (!entry) {
      return null;
    }

    if (
      entry.workspaceMemberId !== null &&
      entry.workspaceMemberId !== workspaceMemberId
    ) {
      return null;
    }

    return entry;
  }

  private async findLatestActiveByService({
    workspaceId,
    workspaceMemberId,
    service,
  }: {
    workspaceId: string;
    workspaceMemberId: string;
    service: string;
  }): Promise<CredentialVaultEntryEntity | null> {
    const entries = await this.entryRepository.find(workspaceId, {
      where: [
        {
          workspaceMemberId,
          service,
          status: CredentialVaultEntryStatus.ACTIVE,
        },
        {
          workspaceMemberId: IsNull(),
          service,
          status: CredentialVaultEntryStatus.ACTIVE,
        },
      ],
      order: { updatedAt: 'DESC' },
    });

    // Prefer the member's own credential over a workspace-shared one.
    return (
      entries.find((entry) => entry.workspaceMemberId === workspaceMemberId) ??
      entries[0] ??
      null
    );
  }

  private encryptPayload(payload: CredentialVaultPayload, workspaceId: string) {
    return this.secretEncryptionService.encryptVersioned(
      JSON.stringify(payload) as PlaintextString,
      { workspaceId },
    );
  }

  private decryptPayload(
    entry: CredentialVaultEntryEntity,
  ): CredentialVaultPayload {
    const decrypted = this.secretEncryptionService.decryptVersionedOrThrow(
      entry.encryptedPayload,
      { workspaceId: entry.workspaceId },
    );

    try {
      const parsed = JSON.parse(decrypted);

      return typeof parsed === 'object' && parsed !== null
        ? (parsed as CredentialVaultPayload)
        : {};
    } catch {
      this.logger.error(
        `Credential vault payload is not valid JSON credentialId=${entry.id}`,
      );

      return {};
    }
  }

  private toMetadata(
    entry: CredentialVaultEntryEntity,
  ): CredentialVaultEntryMetadata {
    return {
      id: entry.id,
      service: entry.service,
      label: entry.label,
      accountIdentifier: entry.accountIdentifier,
      kind: entry.kind,
      status: entry.status,
      lastUsedAt: entry.lastUsedAt,
      lastValidatedAt: entry.lastValidatedAt,
      expiresAt: entry.expiresAt,
      createdAt: entry.createdAt,
      updatedAt: entry.updatedAt,
      isShared: entry.workspaceMemberId === null,
    };
  }
}
