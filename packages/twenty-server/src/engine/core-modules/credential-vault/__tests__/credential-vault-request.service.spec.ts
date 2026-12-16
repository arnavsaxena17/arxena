import { CredentialVaultRequestStatus } from '../entities/credential-vault-request.entity';
import { CredentialVaultRequestService } from '../services/credential-vault-request.service';
import {
  generatePublicToken,
  hashPublicToken,
  isValidPublicTokenFormat,
} from 'src/engine/core-modules/public-token-link/utils/public-token-link.util';

const WORKSPACE_ID = 'workspace-1';
const MEMBER_ID = 'member-1';

const createRequestRepository = () => {
  const rows: Array<Record<string, unknown>> = [];

  const matches = (
    row: Record<string, unknown>,
    where: Record<string, unknown>,
  ) =>
    Object.entries(where).every(([key, value]) => {
      if (value && typeof value === 'object' && 'type' in value) {
        if ((value as { type: string }).type === 'isNull') {
          return row[key] === null || row[key] === undefined;
        }
      }

      return row[key] === value;
    });

  return {
    rows,
    save: jest.fn(
      async (workspaceId: string, entity: Record<string, unknown>) => {
        const row = {
          id: `request-${rows.length + 1}`,
          workspaceId,
          status: CredentialVaultRequestStatus.PENDING,
          submittedAt: null,
          credentialId: null,
          createdAt: new Date(),
          updatedAt: new Date(),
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
  };
};

const createTokenRepository = (rows: Array<Record<string, unknown>>) => ({
  findOne: jest.fn(
    async ({ where }: { where: Record<string, unknown> }) =>
      rows.find((row) => matches(row, where)) ?? null,
  ),
});

const matches = (row: Record<string, unknown>, where: Record<string, unknown>) =>
  Object.entries(where).every(([key, value]) => row[key] === value);

describe('CredentialVaultRequestService', () => {
  const originalServerBaseUrl = process.env.SERVER_BASE_URL;

  beforeEach(() => {
    process.env.SERVER_BASE_URL = 'https://app.example.com';
  });

  afterAll(() => {
    if (originalServerBaseUrl === undefined) {
      delete process.env.SERVER_BASE_URL;
    } else {
      process.env.SERVER_BASE_URL = originalServerBaseUrl;
    }
  });

  const setup = () => {
    const requestRepository = createRequestRepository();
    const tokenRepository = createTokenRepository(requestRepository.rows);
    const credentialVaultService = {
      upsertEntry: jest.fn(async () => ({ id: 'credential-1' })),
    };
    const publicTokenLinkService = {
      claimSingleUse: jest.fn(async () => true),
      releaseClaim: jest.fn(async () => undefined),
    };
    const twentyConfigService = {
      get: jest.fn(() => 'https://app.example.com'),
    };

    const service = new CredentialVaultRequestService(
      credentialVaultService as never,
      publicTokenLinkService as never,
      twentyConfigService as never,
      requestRepository as never,
      tokenRepository as never,
    );

    return {
      service,
      requestRepository,
      credentialVaultService,
      publicTokenLinkService,
    };
  };

  it('creates a link with a hashed token and a 15 minute expiry', async () => {
    const { service, requestRepository } = setup();

    const link = await service.createRequest({
      workspaceId: WORKSPACE_ID,
      workspaceMemberId: MEMBER_ID,
      service: 'naukri',
      label: 'Naukri login',
      fields: ['username', 'password'],
      reason: 'Fetch your Naukri profile',
    });

    expect(link.url).toMatch(
      /^https:\/\/app\.example\.com\/credential-vault\/request\/[A-Za-z0-9_-]{43}$/,
    );
    expect(link.expiresAt.getTime()).toBeGreaterThan(Date.now() + 14 * 60 * 1000);

    const stored = requestRepository.rows[0];

    expect(stored.tokenHash).toHaveLength(64);
    expect(link.url).not.toContain(stored.tokenHash as string);
    expect(stored.fields).toEqual(['username', 'password']);
  });

  it('drops unknown fields and falls back to username + password', async () => {
    const { service, requestRepository } = setup();

    await service.createRequest({
      workspaceId: WORKSPACE_ID,
      workspaceMemberId: MEMBER_ID,
      service: 'naukri',
      label: 'Naukri login',
      fields: ['password', 'evilField'],
    });

    expect(requestRepository.rows[0].fields).toEqual(['password']);

    await service.createRequest({
      workspaceId: WORKSPACE_ID,
      workspaceMemberId: MEMBER_ID,
      service: 'linkedin',
      label: 'LinkedIn login',
      fields: ['notAField'],
    });

    expect(requestRepository.rows[1].fields).toEqual(['username', 'password']);
  });

  it('cancels older pending requests for the same service', async () => {
    const { service, requestRepository } = setup();

    await service.createRequest({
      workspaceId: WORKSPACE_ID,
      workspaceMemberId: MEMBER_ID,
      service: 'naukri',
      label: 'Naukri login',
      fields: ['username', 'password'],
    });
    await service.createRequest({
      workspaceId: WORKSPACE_ID,
      workspaceMemberId: MEMBER_ID,
      service: 'naukri',
      label: 'Naukri login',
      fields: ['username', 'password'],
    });

    expect(requestRepository.rows[0].status).toBe(
      CredentialVaultRequestStatus.CANCELLED,
    );
    expect(requestRepository.rows[1].status).toBe(
      CredentialVaultRequestStatus.PENDING,
    );
  });

  it('submits once and burns the link', async () => {
    const { service, requestRepository, credentialVaultService } = setup();

    const link = await service.createRequest({
      workspaceId: WORKSPACE_ID,
      workspaceMemberId: MEMBER_ID,
      service: 'naukri',
      label: 'Naukri login',
      fields: ['username', 'password'],
    });
    const token = link.url.split('/').pop() as string;

    const result = await service.submitRequest({
      token,
      payload: { username: 'me@example.com', password: 'hunter2' },
    });

    expect(result).toEqual({ credentialId: 'credential-1' });
    expect(credentialVaultService.upsertEntry).toHaveBeenCalledWith(
      expect.objectContaining({
        workspaceId: WORKSPACE_ID,
        workspaceMemberId: MEMBER_ID,
        service: 'naukri',
        payload: { username: 'me@example.com', password: 'hunter2' },
      }),
    );
    expect(requestRepository.rows[0].status).toBe(
      CredentialVaultRequestStatus.SUBMITTED,
    );
    expect(requestRepository.rows[0].credentialId).toBe('credential-1');

    const second = await service.submitRequest({
      token,
      payload: { username: 'me@example.com', password: 'hunter2' },
    });

    expect(second).toBeNull();
  });

  it('rejects an expired link', async () => {
    const { service, requestRepository } = setup();

    const link = await service.createRequest({
      workspaceId: WORKSPACE_ID,
      workspaceMemberId: MEMBER_ID,
      service: 'naukri',
      label: 'Naukri login',
      fields: ['username', 'password'],
      ttlMs: -1000,
    });
    const token = link.url.split('/').pop() as string;

    expect(await service.getRequestView(token)).toBeNull();
    expect(requestRepository.rows[0].status).toBe(
      CredentialVaultRequestStatus.EXPIRED,
    );
  });

  it('returns null for a malformed token', async () => {
    const { service } = setup();

    expect(await service.getRequestView('not-a-token')).toBeNull();
  });

  it('does not write a credential when the single-use claim fails', async () => {
    const { service, credentialVaultService, publicTokenLinkService } = setup();

    publicTokenLinkService.claimSingleUse.mockResolvedValue(false);

    const link = await service.createRequest({
      workspaceId: WORKSPACE_ID,
      workspaceMemberId: MEMBER_ID,
      service: 'naukri',
      label: 'Naukri login',
      fields: ['username', 'password'],
    });
    const token = link.url.split('/').pop() as string;

    const result = await service.submitRequest({
      token,
      payload: { username: 'me@example.com', password: 'hunter2' },
    });

    expect(result).toBeNull();
    expect(credentialVaultService.upsertEntry).not.toHaveBeenCalled();
  });
});

describe('public token link util', () => {
  it('generates a 43 char base64url token and hashes it deterministically', () => {
    const token = generatePublicToken();

    expect(isValidPublicTokenFormat(token)).toBe(true);
    expect(hashPublicToken(token)).toBe(hashPublicToken(token));
    expect(hashPublicToken(token)).toHaveLength(64);
  });
});
