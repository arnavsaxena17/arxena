import { type ToolExecutionContext } from 'src/engine/core-modules/tool/types/tool-execution-context.type';
import { CheckNaukriMfaLoginTool } from 'src/engine/core-modules/tool/tools/naukri-mfa-tool/check-naukri-mfa-login.tool';
import { StartNaukriMfaLoginTool } from 'src/engine/core-modules/tool/tools/naukri-mfa-tool/start-naukri-mfa-login.tool';

const context = {
  workspaceId: 'workspace-1',
  workspaceMemberId: 'member-1',
  threadId: 'thread-1',
} as ToolExecutionContext;

const buildStartTool = () => {
  const credentialVaultService = {
    resolvePayload: jest.fn(
      async (): Promise<{
        entry: { id: string };
        payload: { username: string; password: string };
      } | null> => ({
        entry: { id: 'credential-1' },
        payload: { username: 'arnav@arxena.com', password: 'secret' },
      }),
    ),
    markUsed: jest.fn(async () => undefined),
  };
  const naukriMfaService = {
    startLogin: jest.fn(),
  };

  const naukriAccountService = {
    resolve: jest.fn(
      async (): Promise<Record<string, unknown>> => ({
        outcome: 'RESOLVED',
        account: { id: 'credential-1' },
      }),
    ),
    select: jest.fn(),
  };

  const tool = new StartNaukriMfaLoginTool(
    credentialVaultService as never,
    naukriMfaService as never,
    naukriAccountService as never,
  );

  return {
    tool,
    credentialVaultService,
    naukriMfaService,
    naukriAccountService,
  };
};

describe('StartNaukriMfaLoginTool', () => {
  it('returns the scan link and never the password', async () => {
    const { tool, naukriMfaService } = buildStartTool();

    naukriMfaService.startLogin.mockResolvedValue({
      outcome: 'MFA_REQUIRED',
      shareToken: 'share-token',
      scanUrl: 'https://app.example.com/naukri-mfa/share-token',
      expiresAt: Date.now() + 300_000,
      frameCount: 3,
      registeredMobileNumber: '+91-******7769',
    });

    const output = await tool.execute({}, context);

    expect(output.success).toBe(true);
    expect(output.message).toContain(
      'https://app.example.com/naukri-mfa/share-token',
    );
    expect(JSON.stringify(output)).not.toContain('secret');
    expect(naukriMfaService.startLogin).toHaveBeenCalledWith(
      expect.objectContaining({
        username: 'arnav@arxena.com',
        password: 'secret',
      }),
    );
  });

  it('should ask which account instead of signing one in when several are stored', async () => {
    const { tool, naukriMfaService, naukriAccountService } = buildStartTool();

    naukriAccountService.resolve.mockResolvedValue({
      outcome: 'AMBIGUOUS',
      message: 'Several Naukri logins are stored',
    });

    const output = await tool.execute({}, context);

    expect(output.success).toBe(false);
    expect(output.error).toContain('Several Naukri logins');
    expect(naukriMfaService.startLogin).not.toHaveBeenCalled();
    expect(naukriAccountService.select).not.toHaveBeenCalled();
  });

  it('asks for a stored credential when the vault has none', async () => {
    const { tool, naukriAccountService } = buildStartTool();

    naukriAccountService.resolve.mockResolvedValue({ outcome: 'NONE' });

    const output = await tool.execute({}, context);

    expect(output.success).toBe(false);
    expect(output.error).toContain('request_credential');
  });

  it('surfaces the OTP-only case instead of claiming success', async () => {
    const { tool, naukriMfaService } = buildStartTool();

    naukriMfaService.startLogin.mockResolvedValue({
      outcome: 'OTP_REQUIRED',
      message: 'This Naukri account uses a 6-digit OTP.',
    });

    const output = await tool.execute({}, context);

    expect(output.success).toBe(false);
    expect(output.error).toBe('otp_required');
  });
});

const buildCheckTool = () => {
  const naukriMfaSessionService = {
    get: jest.fn(),
    getLatestForThread: jest.fn(),
  };
  const naukriMfaService = {
    refreshStatus: jest.fn(),
    openLoginUrlInSandbox: jest.fn(async () => ({ opened: true })),
  };

  const tool = new CheckNaukriMfaLoginTool(
    naukriMfaSessionService as never,
    naukriMfaService as never,
  );

  return { tool, naukriMfaSessionService, naukriMfaService };
};

const pendingSession = {
  workspaceId: 'workspace-1',
  workspaceMemberId: 'member-1',
  threadId: 'thread-1',
  naukriToken: 'naukri-token',
  frames: ['a', 'b', 'c'],
  status: 'PENDING' as const,
  createdAt: Date.now(),
  expiresAt: Date.now() + 300_000,
  naukriAccountId: 'credential-1',
};

describe('CheckNaukriMfaLoginTool', () => {
  it('opens the portal and reports success once approved', async () => {
    const { tool, naukriMfaSessionService, naukriMfaService } =
      buildCheckTool();

    naukriMfaSessionService.getLatestForThread.mockResolvedValue({
      tokenHash: 'hash-1',
      session: pendingSession,
    });
    naukriMfaService.refreshStatus.mockResolvedValue({
      ...pendingSession,
      status: 'SUCCESS',
      loginUrl: 'https://recruit.naukri.com/',
      username: 'arnav@arxena.com',
    });

    const output = await tool.execute({ waitSeconds: 0 }, context);

    expect(output.success).toBe(true);
    expect(naukriMfaService.openLoginUrlInSandbox).toHaveBeenCalledWith({
      workspaceId: 'workspace-1',
      workspaceMemberId: 'member-1',
      naukriAccountId: 'credential-1',
      loginUrl: 'https://recruit.naukri.com/',
    });
  });

  it('returns PENDING when the recruiter has not scanned yet', async () => {
    const { tool, naukriMfaSessionService, naukriMfaService } =
      buildCheckTool();

    naukriMfaSessionService.getLatestForThread.mockResolvedValue({
      tokenHash: 'hash-1',
      session: pendingSession,
    });
    naukriMfaService.refreshStatus.mockResolvedValue(pendingSession);

    const output = await tool.execute({ waitSeconds: 0 }, context);

    expect(output.success).toBe(true);
    expect(output.result).toEqual(
      expect.objectContaining({ status: 'PENDING' }),
    );
  });

  it('tells the agent to restart the login when the code expired', async () => {
    const { tool, naukriMfaSessionService, naukriMfaService } =
      buildCheckTool();

    naukriMfaSessionService.getLatestForThread.mockResolvedValue({
      tokenHash: 'hash-1',
      session: pendingSession,
    });
    naukriMfaService.refreshStatus.mockResolvedValue({
      ...pendingSession,
      status: 'EXPIRED',
    });

    const output = await tool.execute({ waitSeconds: 0 }, context);

    expect(output.success).toBe(false);
    expect(output.error).toBe('expired');
    expect(output.message).toContain('start_naukri_mfa_login');
  });

  it('fails clearly when there is no session in the thread', async () => {
    const { tool, naukriMfaSessionService } = buildCheckTool();

    naukriMfaSessionService.getLatestForThread.mockResolvedValue(null);

    const output = await tool.execute({}, context);

    expect(output.success).toBe(false);
    expect(output.error).toBe('no_active_session');
  });
});
