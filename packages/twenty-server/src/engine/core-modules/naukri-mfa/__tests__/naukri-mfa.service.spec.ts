import { NaukriMfaService } from 'src/engine/core-modules/naukri-mfa/services/naukri-mfa.service';
import { type NaukriMfaSession } from 'src/engine/core-modules/naukri-mfa/types/naukri-mfa.types';

const createCacheStorage = () => {
  const store = new Map<string, unknown>();

  return {
    store,
    get: jest.fn(async (key: string) => store.get(key)),
    set: jest.fn(async (key: string, value: unknown) => {
      store.set(key, value);
    }),
    setIfAbsent: jest.fn(async (key: string, value: unknown) => {
      if (store.has(key)) {
        return false;
      }

      store.set(key, value);

      return true;
    }),
    mdel: jest.fn(async (keys: string[]) => {
      keys.forEach((key) => store.delete(key));
    }),
  };
};

const buildService = () => {
  const sessionService = {
    create: jest.fn(async () => ({
      shareToken: 'share-token',
      expiresAt: Date.now() + 300_000,
    })),
    updateStatus: jest.fn(async ({ status, loginUrl }) => ({
      ...baseSession,
      status,
      ...(loginUrl ? { loginUrl } : {}),
    })),
  };
  const computerService = {
    extendDesktop: jest.fn(async () => undefined),
    execute: jest.fn(
      async (_request: {
        command?: string;
      }): Promise<{
        summary: string;
        text: string;
        files: never[];
      }> => ({
        summary: 'ok',
        text: '{"loginAppId":"app-1","macAddress":"02:aa:bb:cc:dd:ee","appVersion":"1.1.20","systemHostName":"host","systemUserName":"user"}',
        files: [],
      }),
    ),
  };
  const twentyConfigService = {
    get: jest.fn(() => 'https://app.example.com'),
  };
  const cacheStorage = createCacheStorage();
  const naukriAccountService = { markSignedIn: jest.fn() };

  const service = new NaukriMfaService(
    sessionService as never,
    computerService as never,
    twentyConfigService as never,
    cacheStorage as never,
    naukriAccountService as never,
  );

  return {
    service,
    sessionService,
    computerService,
    cacheStorage,
    naukriAccountService,
  };
};

const baseSession: NaukriMfaSession = {
  workspaceId: 'workspace-1',
  workspaceMemberId: 'member-1',
  threadId: 'thread-1',
  naukriToken: 'naukri-token',
  frames: ['frame-1', 'frame-2', 'frame-3'],
  status: 'PENDING',
  createdAt: Date.now(),
  expiresAt: Date.now() + 300_000,
};

const jsonResponse = (body: unknown, status = 200) =>
  ({
    ok: status >= 200 && status < 300,
    status,
    json: async () => body,
  }) as Response;

describe('NaukriMfaService', () => {
  const originalFetch = global.fetch;
  const originalServerBaseUrl = process.env.SERVER_BASE_URL;

  beforeEach(() => {
    process.env.SERVER_BASE_URL = 'https://app.example.com';
  });

  afterEach(() => {
    global.fetch = originalFetch;
  });

  afterAll(() => {
    if (originalServerBaseUrl === undefined) {
      delete process.env.SERVER_BASE_URL;
    } else {
      process.env.SERVER_BASE_URL = originalServerBaseUrl;
    }
  });

  it('returns a scan link when Naukri asks for MFA', async () => {
    const { service, sessionService } = buildService();

    global.fetch = jest
      .fn()
      .mockResolvedValueOnce(
        jsonResponse(
          {
            error: { customErrorCode: 8062 },
            metaData: {
              token: 'mfa-token',
              registeredMobileNumber: '+91-******7769',
            },
          },
          403,
        ),
      )
      .mockResolvedValueOnce(
        jsonResponse({ mfaStatus: 'PENDING', qr: ['a', 'b', 'c'] }),
      ) as never;

    const result = await service.startLogin({
      workspaceId: 'workspace-1',
      workspaceMemberId: 'member-1',
      threadId: 'thread-1',
      username: 'arnav@arxena.com',
      password: 'secret',
    });

    expect(result.outcome).toBe('MFA_REQUIRED');
    expect(sessionService.create).toHaveBeenCalledWith(
      expect.objectContaining({
        naukriToken: 'mfa-token',
        frames: ['a', 'b', 'c'],
      }),
    );
    if (result.outcome === 'MFA_REQUIRED') {
      expect(result.scanUrl).toBe(
        'https://app.example.com/naukri-mfa/share-token',
      );
      expect(result.frameCount).toBe(3);
    }
  });

  it('registers a device identity when the sandbox has none and reuses it', async () => {
    const { service, computerService } = buildService();

    computerService.execute.mockImplementation(
      async (request: { command?: string }) => {
        const command = request.command ?? '';
        const decoded = Buffer.from(
          command
            .replace(/^echo /, '')
            .replace(/ \| base64 -d \| python3 -$/, ''),
          'base64',
        ).toString('utf8');

        if (decoded.includes('register/app')) {
          return { summary: 'ok', text: '', files: [] };
        }

        if (decoded.includes('loginAppId') && decoded.includes('config_path')) {
          return { summary: 'ok', text: '{"loginAppId":""}', files: [] };
        }

        return {
          summary: 'ok',
          text: '{"macAddress":"02:aa:bb:cc:dd:ee","systemHostName":"host","systemUserName":"user"}',
          files: [],
        };
      },
    );

    const fetchMock = jest
      .fn()
      .mockResolvedValueOnce(jsonResponse({ loginAppId: 'server-app-id' }))
      .mockResolvedValueOnce(
        jsonResponse(
          {
            error: { customErrorCode: 8062 },
            metaData: { token: 'mfa-token' },
          },
          403,
        ),
      )
      .mockResolvedValueOnce(
        jsonResponse({ mfaStatus: 'PENDING', qr: ['a', 'b', 'c'] }),
      );

    global.fetch = fetchMock as never;

    await service.startLogin({
      workspaceId: 'workspace-1',
      workspaceMemberId: 'member-1',
      threadId: 'thread-1',
      username: 'arnav@arxena.com',
      password: 'secret',
    });

    expect(fetchMock.mock.calls[0][0]).toContain('/register/app');

    const loginBody = JSON.parse(
      (fetchMock.mock.calls[1][1] as { body: string }).body,
    );

    expect(loginBody.loginAppId).toBe('server-app-id');
    expect(loginBody.macAddress).toBe('02:aa:bb:cc:dd:ee');
    expect(loginBody.additionalData).toEqual({
      systemHostName: 'host',
      systemUserName: 'user',
    });
  });

  it('reports OTP accounts instead of pretending the QR flow can finish them', async () => {
    const { service } = buildService();

    global.fetch = jest.fn().mockResolvedValueOnce(
      jsonResponse(
        {
          error: {
            customErrorCode: 8019,
            errorMessage: { DEFAULT: 'OTP sent' },
          },
        },
        403,
      ),
    ) as never;

    const result = await service.startLogin({
      workspaceId: 'workspace-1',
      workspaceMemberId: 'member-1',
      threadId: 'thread-1',
      username: 'arnav@arxena.com',
      password: 'secret',
    });

    expect(result.outcome).toBe('OTP_REQUIRED');
  });

  it('should stop before Naukri on the third login in a row and allow it again after a completed one', async () => {
    const { service } = buildService();
    const fetchMock = jest.fn(async () =>
      jsonResponse(
        {
          error: {
            customErrorCode: 1,
            errorMessage: { DEFAULT: 'Incorrect username or password.' },
          },
        },
        403,
      ),
    );

    global.fetch = fetchMock as never;

    const account = {
      workspaceId: 'workspace-1',
      workspaceMemberId: 'member-1',
      naukriAccountId: 'account-a',
    };
    const login = (naukriAccountId = 'account-a') =>
      service.startLogin({
        ...account,
        naukriAccountId,
        threadId: 'thread-1',
        username: 'arnav@arxena.com',
        password: 'secret',
      });

    await login();
    await login();
    const third = await login();

    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(third).toEqual({
      outcome: 'FAILED',
      message: expect.stringContaining('possible in 60 minutes'),
    });

    await login('account-b');
    expect(fetchMock).toHaveBeenCalledTimes(3);

    await service.openLoginUrlInSandbox({
      ...account,
      loginUrl: 'https://recruit.naukri.com/',
    });
    await login();
    expect(fetchMock).toHaveBeenCalledTimes(4);
  });

  it('maps a SUCCESS status to the login URL and stores it', async () => {
    const { service, sessionService } = buildService();

    global.fetch = jest.fn().mockResolvedValueOnce(
      jsonResponse({
        mfaStatus: 'SUCCESS',
        metaData: {
          loginUrl: 'https://recruit.naukri.com/',
          username: 'arnav@arxena.com',
        },
      }),
    ) as never;

    const refreshed = await service.refreshStatus({
      tokenHash: 'hash-1',
      session: baseSession,
    });

    expect(refreshed.status).toBe('SUCCESS');
    expect(refreshed.loginUrl).toBe('https://recruit.naukri.com/');
    expect(sessionService.updateStatus).toHaveBeenCalledWith(
      expect.objectContaining({
        status: 'SUCCESS',
        loginUrl: 'https://recruit.naukri.com/',
      }),
    );
  });

  it('leaves loginUrl unset when Naukri omits it', async () => {
    const { service } = buildService();

    global.fetch = jest.fn().mockResolvedValueOnce(
      jsonResponse({
        mfaStatus: 'SUCCESS',
        metaData: { secureToken: 'secure-token' },
      }),
    ) as never;

    const refreshed = await service.refreshStatus({
      tokenHash: 'hash-1',
      session: baseSession,
    });

    expect(refreshed.status).toBe('SUCCESS');
    expect(refreshed.loginUrl).toBeUndefined();
  });

  it('does not ask Naukri again inside the status cache window', async () => {
    const { service } = buildService();
    const fetchMock = jest
      .fn()
      .mockResolvedValue(jsonResponse({ mfaStatus: 'PENDING' }));

    global.fetch = fetchMock as never;

    await service.refreshStatus({ tokenHash: 'hash-1', session: baseSession });
    await service.refreshStatus({ tokenHash: 'hash-1', session: baseSession });

    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('opens the login URL in the sandbox desktop', async () => {
    const { service, computerService } = buildService();

    const result = await service.openLoginUrlInSandbox({
      workspaceId: 'workspace-1',
      workspaceMemberId: 'member-1',
      loginUrl: 'https://recruit.naukri.com/',
    });

    expect(result.opened).toBe(true);
    expect(computerService.execute).toHaveBeenCalledWith(
      { action: 'open', url: 'https://recruit.naukri.com/' },
      { sessionId: 'workspace-1:member-1' },
    );
    expect(computerService.extendDesktop).toHaveBeenCalledWith(
      'workspace-1:member-1',
    );
  });

  it('should sign an account in on its own desktop and remember it for approval', async () => {
    const { service, sessionService, computerService, naukriAccountService } =
      buildService();

    global.fetch = jest
      .fn()
      .mockResolvedValueOnce(
        jsonResponse(
          { error: { customErrorCode: 8062 }, metaData: { token: 'mfa' } },
          403,
        ),
      )
      .mockResolvedValueOnce(
        jsonResponse({ mfaStatus: 'PENDING', qr: ['a', 'b', 'c'] }),
      ) as never;

    const account = {
      workspaceId: 'workspace-1',
      workspaceMemberId: 'member-1',
      naukriAccountId: 'account-b',
    };

    await service.startLogin({
      ...account,
      threadId: 'thread-1',
      username: 'b@arxena.com',
      password: 'secret',
    });
    await service.openLoginUrlInSandbox({
      ...account,
      loginUrl: 'https://recruit.naukri.com/',
    });

    const desktops = computerService.execute.mock.calls.map(
      (call) =>
        (call as unknown as [unknown, { sessionId: string }])[1].sessionId,
    );

    expect(new Set(desktops)).toEqual(
      new Set(['workspace-1:member-1:account-b']),
    );
    expect(sessionService.create).toHaveBeenCalledWith(
      expect.objectContaining({ naukriAccountId: 'account-b' }),
    );
    expect(naukriAccountService.markSignedIn).toHaveBeenCalledWith(
      'workspace-1:member-1:account-b',
    );
  });
});
