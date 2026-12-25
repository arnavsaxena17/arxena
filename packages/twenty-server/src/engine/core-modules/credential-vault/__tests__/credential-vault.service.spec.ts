import { FindOperator } from 'typeorm';

import { type EncryptedString } from 'src/engine/core-modules/secret-encryption/branded-strings/encrypted-string.type';
import { type PlaintextString } from 'src/engine/core-modules/secret-encryption/branded-strings/plaintext-string.type';

import { CredentialVaultService } from '../services/credential-vault.service';
import {
  CredentialVaultEntryKind,
  CredentialVaultEntryStatus,
} from '../entities/credential-vault-entry.entity';

const WORKSPACE_ID = 'workspace-1';
const MEMBER_ID = 'member-1';

const createRepository = () => {
  const rows: Array<Record<string, unknown>> = [];

  const matches = (
    row: Record<string, unknown>,
    where: Record<string, unknown>,
  ) =>
    Object.entries(where).every(([key, value]) => {
      if (value instanceof FindOperator) {
        if (value.type === 'isNull') {
          return row[key] === null || row[key] === undefined;
        }

        return true;
      }

      return row[key] === value;
    });

  return {
    rows,
    find: jest.fn(
      async (_workspaceId: string, options?: { where?: unknown }) => {
        const where = options?.where;
        const clauses = Array.isArray(where) ? where : where ? [where] : [{}];

        return rows.filter((row) =>
          clauses.some((clause) =>
            matches(row, clause as Record<string, unknown>),
          ),
        );
      },
    ),
    findOneBy: jest.fn(
      async (_workspaceId: string, where: Record<string, unknown>) =>
        rows.find((row) => matches(row, where)) ?? null,
    ),
    save: jest.fn(
      async (_workspaceId: string, entity: Record<string, unknown>) => {
        const row = {
          id: `entry-${rows.length + 1}`,
          status: CredentialVaultEntryStatus.ACTIVE,
          createdAt: new Date(),
          updatedAt: new Date(),
          deletedAt: null,
          ...entity,
        };

        rows.push(row);

        return row;
      },
    ),
    update: jest.fn(
      async (
        _workspaceId: string,
        criteria: Record<string, unknown>,
        partial: Record<string, unknown>,
      ) => {
        const row = rows.find((candidate) => matches(candidate, criteria));

        if (row) {
          Object.assign(row, partial);
        }

        return { affected: row ? 1 : 0 };
      },
    ),
    softDelete: jest.fn(
      async (_workspaceId: string, criteria: Record<string, unknown>) => {
        const row = rows.find((candidate) => matches(candidate, criteria));

        if (row) {
          row.deletedAt = new Date();
        }

        return { affected: row ? 1 : 0 };
      },
    ),
  };
};

const createEncryptionService = () => ({
  encryptVersioned: jest.fn(
    (value: PlaintextString) =>
      `enc:v2:${Buffer.from(value).toString('base64')}` as EncryptedString,
  ),
  decryptVersionedOrThrow: jest.fn(
    (value: EncryptedString) =>
      Buffer.from(value.replace('enc:v2:', ''), 'base64').toString(
        'utf8',
      ) as PlaintextString,
  ),
});

describe('CredentialVaultService', () => {
  const setup = () => {
    const repository = createRepository();
    const encryption = createEncryptionService();
    const service = new CredentialVaultService(
      encryption as never,
      repository as never,
    );

    return { service, repository, encryption };
  };

  it('should keep both Naukri accounts when a second one reuses the label', async () => {
    const { service, repository } = setup();
    const store = (username: string, password: string) =>
      service.upsertEntry({
        workspaceId: WORKSPACE_ID,
        workspaceMemberId: MEMBER_ID,
        service: 'naukri',
        label: 'Naukri login',
        kind: CredentialVaultEntryKind.PASSWORD,
        payload: { username, password },
      });

    const first = await store('a@example.com', 'one');
    const second = await store('b@example.com', 'two');
    const firstAgain = await store('A@example.com', 'three');
    const secondAgain = await store('b@example.com', 'four');

    expect(second.id).not.toBe(first.id);
    expect(second.label).toBe('Naukri login (b@example.com)');
    expect(firstAgain.id).toBe(first.id);
    expect(secondAgain.id).toBe(second.id);
    expect(repository.rows).toHaveLength(2);
  });

  it('encrypts the payload and never stores plaintext', async () => {
    const { service, repository } = setup();

    const entry = await service.upsertEntry({
      workspaceId: WORKSPACE_ID,
      workspaceMemberId: MEMBER_ID,
      service: 'naukri',
      label: 'Naukri login',
      kind: CredentialVaultEntryKind.PASSWORD,
      payload: { username: 'me@example.com', password: 'hunter2' },
    });

    expect(entry.encryptedPayload).toMatch(/^enc:v2:/);
    expect(entry.encryptedPayload).not.toContain('hunter2');
    expect(entry.accountIdentifier).toBe('me@example.com');
    expect(repository.rows).toHaveLength(1);
  });

  it('resolves the decrypted payload for the owner', async () => {
    const { service } = setup();

    const entry = await service.upsertEntry({
      workspaceId: WORKSPACE_ID,
      workspaceMemberId: MEMBER_ID,
      service: 'naukri',
      label: 'Naukri login',
      kind: CredentialVaultEntryKind.PASSWORD,
      payload: { username: 'me@example.com', password: 'hunter2' },
    });

    const resolved = await service.resolvePayload({
      workspaceId: WORKSPACE_ID,
      workspaceMemberId: MEMBER_ID,
      credentialId: entry.id,
    });

    expect(resolved?.payload).toEqual({
      username: 'me@example.com',
      password: 'hunter2',
    });
  });

  it('does not resolve another member personal credential', async () => {
    const { service } = setup();

    const entry = await service.upsertEntry({
      workspaceId: WORKSPACE_ID,
      workspaceMemberId: MEMBER_ID,
      service: 'naukri',
      label: 'Naukri login',
      kind: CredentialVaultEntryKind.PASSWORD,
      payload: { username: 'me@example.com', password: 'hunter2' },
    });

    const resolved = await service.resolvePayload({
      workspaceId: WORKSPACE_ID,
      workspaceMemberId: 'member-2',
      credentialId: entry.id,
    });

    expect(resolved).toBeNull();
  });

  it('replaces an existing entry with the same owner, service and label', async () => {
    const { service, repository } = setup();

    await service.upsertEntry({
      workspaceId: WORKSPACE_ID,
      workspaceMemberId: MEMBER_ID,
      service: 'naukri',
      label: 'Naukri login',
      kind: CredentialVaultEntryKind.PASSWORD,
      payload: { username: 'me@example.com', password: 'old' },
    });

    await service.upsertEntry({
      workspaceId: WORKSPACE_ID,
      workspaceMemberId: MEMBER_ID,
      service: 'naukri',
      label: 'Naukri login',
      kind: CredentialVaultEntryKind.PASSWORD,
      payload: { username: 'me@example.com', password: 'new' },
    });

    expect(repository.rows).toHaveLength(1);

    const resolved = await service.resolvePayload({
      workspaceId: WORKSPACE_ID,
      workspaceMemberId: MEMBER_ID,
      service: 'naukri',
    });

    expect(resolved?.payload.password).toBe('new');
  });

  it('lists only the member own entries and workspace-shared ones', async () => {
    const { service } = setup();

    await service.upsertEntry({
      workspaceId: WORKSPACE_ID,
      workspaceMemberId: MEMBER_ID,
      service: 'naukri',
      label: 'Mine',
      kind: CredentialVaultEntryKind.PASSWORD,
      payload: { username: 'me@example.com', password: 'x' },
    });
    await service.upsertEntry({
      workspaceId: WORKSPACE_ID,
      workspaceMemberId: 'member-2',
      service: 'linkedin',
      label: 'Theirs',
      kind: CredentialVaultEntryKind.PASSWORD,
      payload: { username: 'them@example.com', password: 'y' },
    });
    await service.upsertEntry({
      workspaceId: WORKSPACE_ID,
      workspaceMemberId: null,
      service: 'whatsapp',
      label: 'Shared',
      kind: CredentialVaultEntryKind.API_KEY,
      payload: { apiKey: 'shared-key' },
    });

    const entries = await service.listEntries({
      workspaceId: WORKSPACE_ID,
      workspaceMemberId: MEMBER_ID,
    });

    expect(entries.map((entry) => entry.label).sort()).toEqual([
      'Mine',
      'Shared',
    ]);
    expect(entries.find((entry) => entry.label === 'Shared')?.isShared).toBe(
      true,
    );
  });

  it('soft deletes and revokes an entry on delete', async () => {
    const { service, repository } = setup();

    const entry = await service.upsertEntry({
      workspaceId: WORKSPACE_ID,
      workspaceMemberId: MEMBER_ID,
      service: 'naukri',
      label: 'Naukri login',
      kind: CredentialVaultEntryKind.PASSWORD,
      payload: { username: 'me@example.com', password: 'x' },
    });

    const deleted = await service.deleteEntry({
      workspaceId: WORKSPACE_ID,
      workspaceMemberId: MEMBER_ID,
      credentialId: entry.id,
    });

    expect(deleted).toBe(true);
    expect(repository.rows[0].status).toBe(CredentialVaultEntryStatus.REVOKED);
    expect(repository.rows[0].deletedAt).toBeInstanceOf(Date);
  });

  it('refuses to delete another member personal entry', async () => {
    const { service } = setup();

    const entry = await service.upsertEntry({
      workspaceId: WORKSPACE_ID,
      workspaceMemberId: MEMBER_ID,
      service: 'naukri',
      label: 'Naukri login',
      kind: CredentialVaultEntryKind.PASSWORD,
      payload: { username: 'me@example.com', password: 'x' },
    });

    const deleted = await service.deleteEntry({
      workspaceId: WORKSPACE_ID,
      workspaceMemberId: 'member-2',
      credentialId: entry.id,
    });

    expect(deleted).toBe(false);
  });
});
