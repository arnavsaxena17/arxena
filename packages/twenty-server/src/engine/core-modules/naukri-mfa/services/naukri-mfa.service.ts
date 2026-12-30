import { Injectable, Logger } from '@nestjs/common';

import { InjectCacheStorage } from 'src/engine/core-modules/cache-storage/decorators/cache-storage.decorator';
import { CacheStorageService } from 'src/engine/core-modules/cache-storage/services/cache-storage.service';
import { CacheStorageNamespace } from 'src/engine/core-modules/cache-storage/types/cache-storage-namespace.enum';
import { ComputerService } from 'src/engine/core-modules/computer/computer.service';
import {
  NAUKRI_LOGIN_ATTEMPT_WINDOW_MS,
  NAUKRI_LOGIN_BASE_URL,
  NAUKRI_LOGIN_MAX_ATTEMPTS,
  NAUKRI_USER_BASE_URL,
  NAUKRI_MFA_DEFAULT_APP_VERSION,
  NAUKRI_MFA_LAUNCHER_CONFIG_PATH,
  NAUKRI_MFA_QR_EXPIRY_SECONDS,
  NAUKRI_MFA_REQUIRED_ERROR_CODE,
  NAUKRI_MFA_STATUS_CACHE_MS,
  NAUKRI_OTP_ERROR_CODES,
} from 'src/engine/core-modules/naukri-mfa/constants/naukri-mfa.constants';
import { buildComputerSessionId } from 'src/engine/core-modules/computer/utils/build-computer-session-id.util';
import { NaukriAccountService } from 'src/engine/core-modules/naukri-mfa/services/naukri-account.service';
import { NaukriMfaSessionService } from 'src/engine/core-modules/naukri-mfa/services/naukri-mfa-session.service';
import {
  type NaukriDesktopLoginResult,
  type NaukriMfaSession,
  type NaukriMfaStatus,
} from 'src/engine/core-modules/naukri-mfa/types/naukri-mfa.types';
import { TwentyConfigService } from 'src/engine/core-modules/twenty-config/twenty-config.service';

type NaukriDeviceIdentity = {
  loginAppId: string;
  macAddress: string;
  appVersion: string;
  systemHostName: string;
  systemUserName: string;
};

type NaukriLoginResponse = {
  error?: {
    customErrorCode?: number;
    errorMessage?: { DEFAULT?: string; mobileApp?: string };
  };
  metaData?: {
    token?: string;
    registeredMobileNumber?: string;
    loginUrl?: string;
    secureToken?: string;
    companyId?: string;
    userId?: string;
    username?: string;
  };
};

type NaukriQrResponse = {
  mfaStatus?: NaukriMfaStatus;
  qr?: string[] | null;
};

type NaukriStatusResponse = {
  mfaStatus?: NaukriMfaStatus;
  metaData?: {
    loginUrl?: string;
    secureToken?: string;
    companyId?: string;
    userId?: string;
    username?: string;
  };
};

export type StartNaukriMfaLoginResult =
  | {
      outcome: 'MFA_REQUIRED';
      shareToken: string;
      scanUrl: string;
      expiresAt: number;
      frameCount: number;
      registeredMobileNumber?: string;
    }
  | {
      outcome: 'LOGGED_IN';
      loginUrl?: string;
    }
  | {
      outcome: 'OTP_REQUIRED';
      message: string;
    }
  | {
      outcome: 'FAILED';
      message: string;
    };

const NAUKRI_HEADERS = {
  'Content-Type': 'application/json',
  SystemId: 'naukriIndia',
  AppId: '114',
  Origin: 'https://www.naukri.com',
  Referer: 'https://www.naukri.com/recruit/login',
  'User-Agent':
    'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
};

// Reads the sandbox's device facts. The launcher reports the same MAC,
// hostname and OS user, so the login request must carry them too.
const DEVICE_FACTS_SCRIPT = `
import json, os, socket

mac = ""
try:
    with open("/sys/class/net/eth0/address", "r", encoding="utf-8") as handle:
        mac = handle.read().strip()
except Exception:
    pass

print(json.dumps({
    "macAddress": mac,
    "systemHostName": socket.gethostname(),
    "systemUserName": os.environ.get("USER") or "user",
}))
`;

// The launcher persists the server-assigned loginAppId in its electron-store
// config. Reading it here keeps this flow on the same device identity the
// launcher would use.
const READ_LOGIN_APP_ID_SCRIPT = `
import json

config_path = ${JSON.stringify(NAUKRI_MFA_LAUNCHER_CONFIG_PATH)}
try:
    with open(config_path, "r", encoding="utf-8") as handle:
        config = json.load(handle)
    print(json.dumps({"loginAppId": config.get("loginAppId") or ""}))
except Exception:
    print(json.dumps({"loginAppId": ""}))
`;

const WRITE_LOGIN_APP_ID_SCRIPT = `
import json, os

config_path = ${JSON.stringify(NAUKRI_MFA_LAUNCHER_CONFIG_PATH)}
config = {}
try:
    with open(config_path, "r", encoding="utf-8") as handle:
        config = json.load(handle)
except Exception:
    config = {}

config["loginAppId"] = ${JSON.stringify('__LOGIN_APP_ID__')}
os.makedirs(os.path.dirname(config_path), exist_ok=True)
with open(config_path, "w", encoding="utf-8") as handle:
    json.dump(config, handle)
print(json.dumps({"ok": True}))
`;

@Injectable()
export class NaukriMfaService {
  private readonly logger = new Logger(NaukriMfaService.name);

  constructor(
    private readonly naukriMfaSessionService: NaukriMfaSessionService,
    private readonly computerService: ComputerService,
    private readonly twentyConfigService: TwentyConfigService,
    @InjectCacheStorage(CacheStorageNamespace.EngineNaukriMfa)
    private readonly cacheStorage: CacheStorageService,
    private readonly naukriAccountService: NaukriAccountService,
  ) {}

  async startLogin({
    workspaceId,
    workspaceMemberId,
    threadId,
    naukriAccountId,
    username,
    password,
  }: {
    workspaceId: string;
    workspaceMemberId: string | null;
    threadId: string | null;
    naukriAccountId?: string;
    username: string;
    password: string;
  }): Promise<StartNaukriMfaLoginResult> {
    const sessionId = this.desktopOf({
      workspaceId,
      workspaceMemberId,
      naukriAccountId,
    });

    if (!sessionId) {
      return {
        outcome: 'FAILED',
        message:
          'Naukri login needs the user desktop, but this turn has no workspace member.',
      };
    }

    const identity = await this.readDeviceIdentity(sessionId);

    if (!identity.macAddress) {
      return {
        outcome: 'FAILED',
        message:
          'Could not read the desktop device identity. Make sure the computer is enabled and try again.',
      };
    }

    if (!(await this.claimLoginAttempt(sessionId))) {
      return {
        outcome: 'FAILED',
        message: await this.loginLimitMessage(sessionId),
      };
    }

    const login = await this.requestDesktopLogin({
      username,
      password,
      identity,
    });

    if (login.outcome === 'LOGGED_IN') {
      await this.computerService.extendDesktop(sessionId);

      return { outcome: 'LOGGED_IN', loginUrl: login.loginUrl };
    }

    if (login.outcome === 'OTP_REQUIRED') {
      return { outcome: 'OTP_REQUIRED', message: login.message };
    }

    if (login.outcome === 'FAILED') {
      return { outcome: 'FAILED', message: login.message };
    }

    const qr = await this.requestQrFrames(login.token);

    if (!qr || qr.length === 0) {
      return {
        outcome: 'FAILED',
        message:
          'Naukri asked for MFA but did not return a QR code. Try again in a moment.',
      };
    }

    const expiresAt = Date.now() + NAUKRI_MFA_QR_EXPIRY_SECONDS * 1000;
    const { shareToken } = await this.naukriMfaSessionService.create({
      workspaceId,
      workspaceMemberId,
      threadId,
      ...(naukriAccountId !== undefined && { naukriAccountId }),
      naukriToken: login.token,
      frames: qr,
      expiresAt,
    });

    return {
      outcome: 'MFA_REQUIRED',
      shareToken,
      scanUrl: this.buildScanUrl(shareToken),
      expiresAt,
      frameCount: qr.length,
      registeredMobileNumber: login.registeredMobileNumber,
    };
  }

  // Returns the current status, asking Naukri at most once per cache window.
  async refreshStatus({
    tokenHash,
    session,
  }: {
    tokenHash: string;
    session: NaukriMfaSession;
  }): Promise<NaukriMfaSession> {
    if (session.status !== 'PENDING') {
      return session;
    }

    if (session.expiresAt <= Date.now()) {
      return (
        (await this.naukriMfaSessionService.updateStatus({
          tokenHash,
          status: 'EXPIRED',
        })) ?? { ...session, status: 'EXPIRED' }
      );
    }

    const cacheKey = `status:${tokenHash}`;
    const cached = await this.cacheStorage.get<NaukriMfaStatus>(cacheKey);

    // Only a non-terminal answer is safe to replay from cache. SUCCESS carries
    // the login URL, so it must always come from a fresh Naukri response.
    if (cached && cached === 'PENDING') {
      return session;
    }

    const response = await this.requestStatus(session.naukriToken);
    const status = response?.mfaStatus ?? 'ERROR';

    if (status === 'SUCCESS') {
      const metaData = response?.metaData ?? {};

      // The launcher opens metaData.loginUrl in Chrome; there is no other
      // field that carries the logged-in portal URL.
      return (
        (await this.naukriMfaSessionService.updateStatus({
          tokenHash,
          status,
          loginUrl: metaData.loginUrl,
          secureToken: metaData.secureToken,
          companyId: metaData.companyId,
          userId: metaData.userId,
          username: metaData.username,
        })) ?? { ...session, status, loginUrl: metaData.loginUrl }
      );
    }

    if (status !== 'PENDING') {
      return (
        (await this.naukriMfaSessionService.updateStatus({
          tokenHash,
          status,
        })) ?? { ...session, status }
      );
    }

    await this.cacheStorage.set(cacheKey, status, NAUKRI_MFA_STATUS_CACHE_MS);

    return session;
  }

  // Opens the logged-in recruiter portal in the sandbox Chrome. The driver's
  // open action targets the CDP-visible profile, which is the same profile the
  // launcher's google-chrome wrapper uses.
  async openLoginUrlInSandbox({
    workspaceId,
    workspaceMemberId,
    naukriAccountId,
    loginUrl,
  }: {
    workspaceId: string;
    workspaceMemberId: string | null;
    naukriAccountId?: string;
    loginUrl: string;
  }): Promise<{ opened: boolean; error?: string }> {
    const sessionId = this.desktopOf({
      workspaceId,
      workspaceMemberId,
      naukriAccountId,
    });

    if (!sessionId) {
      return { opened: false, error: 'No workspace member for the desktop' };
    }

    const result = await this.computerService.execute(
      { action: 'open', url: loginUrl },
      { sessionId },
    );

    if (result.error) {
      return { opened: false, error: result.error };
    }

    await this.computerService.extendDesktop(sessionId);
    await this.naukriAccountService.markSignedIn(sessionId);
    await this.cacheStorage.mdel(this.loginAttemptKeys(sessionId));

    return { opened: true };
  }

  // One key per allowed attempt, so parallel runs cannot claim the same one
  private async claimLoginAttempt(sessionId: string): Promise<boolean> {
    for (const key of this.loginAttemptKeys(sessionId)) {
      if (
        await this.cacheStorage.setIfAbsent(
          key,
          Date.now(),
          NAUKRI_LOGIN_ATTEMPT_WINDOW_MS,
        )
      ) {
        return true;
      }
    }

    return false;
  }

  private async loginLimitMessage(sessionId: string): Promise<string> {
    const attemptedAt = await Promise.all(
      this.loginAttemptKeys(sessionId).map((key) =>
        this.cacheStorage.get<number>(key),
      ),
    );
    const nextAttemptAt =
      Math.min(...attemptedAt.map((time) => time ?? Date.now())) +
      NAUKRI_LOGIN_ATTEMPT_WINDOW_MS;
    const waitMinutes = Math.ceil((nextAttemptAt - Date.now()) / 60_000);

    return `Stopped before contacting Naukri: ${NAUKRI_LOGIN_MAX_ATTEMPTS} logins in a row were not completed, and more would lock the account. Do not try again in this run. Tell the recruiter; the next login is possible in ${waitMinutes} minutes.`;
  }

  private loginAttemptKeys(sessionId: string): string[] {
    return Array.from(
      { length: NAUKRI_LOGIN_MAX_ATTEMPTS },
      (_, index) => `login-attempt:${sessionId}:${index}`,
    );
  }

  // Never the thread's desktop: a login belongs to a member
  private desktopOf({
    workspaceId,
    workspaceMemberId,
    naukriAccountId,
  }: {
    workspaceId: string;
    workspaceMemberId: string | null;
    naukriAccountId?: string;
  }): string | undefined {
    return buildComputerSessionId({
      workspaceId,
      workspaceMemberId: workspaceMemberId ?? undefined,
      naukriAccountId,
    });
  }

  buildScanUrl(shareToken: string): string {
    const serverUrl = (
      process.env.SERVER_BASE_URL?.trim() ||
      this.twentyConfigService.get('SERVER_URL') ||
      'http://localhost:3000'
    ).replace(/\/$/, '');

    return `${serverUrl}/naukri-mfa/${encodeURIComponent(shareToken)}`;
  }

  private async requestDesktopLogin({
    username,
    password,
    identity,
  }: {
    username: string;
    password: string;
    identity: NaukriDeviceIdentity;
  }): Promise<NaukriDesktopLoginResult> {
    const response = await this.postJson<NaukriLoginResponse>(
      `${NAUKRI_LOGIN_BASE_URL}/login/app/desktop`,
      {
        username,
        password,
        source: 'electronApp',
        macAddress: identity.macAddress,
        loginAppVersion: identity.appVersion,
        loginAppId: identity.loginAppId,
        additionalData: {
          systemHostName: identity.systemHostName,
          systemUserName: identity.systemUserName,
        },
      },
    );

    if (!response) {
      return {
        outcome: 'FAILED',
        message: 'Naukri did not respond to the login request.',
      };
    }

    const errorCode = response.error?.customErrorCode;
    const metaData = response.metaData ?? {};

    if (errorCode === NAUKRI_MFA_REQUIRED_ERROR_CODE && metaData.token) {
      return {
        outcome: 'MFA_REQUIRED',
        token: metaData.token,
        registeredMobileNumber: metaData.registeredMobileNumber,
      };
    }

    if (errorCode && NAUKRI_OTP_ERROR_CODES.has(errorCode)) {
      return {
        outcome: 'OTP_REQUIRED',
        errorCode,
        message:
          'This Naukri account uses a 6-digit OTP instead of the Recruiter app QR. The QR flow cannot complete it.',
      };
    }

    if (errorCode) {
      return {
        outcome: 'FAILED',
        errorCode,
        message:
          response.error?.errorMessage?.DEFAULT ??
          response.error?.errorMessage?.mobileApp ??
          `Naukri rejected the login (code ${errorCode}).`,
      };
    }

    if (metaData.loginUrl) {
      return {
        outcome: 'LOGGED_IN',
        loginUrl: metaData.loginUrl,
        secureToken: metaData.secureToken,
        companyId: metaData.companyId,
        userId: metaData.userId,
        username: metaData.username,
      };
    }

    return {
      outcome: 'FAILED',
      message: 'Naukri returned an unexpected login response.',
    };
  }

  private async requestQrFrames(token: string): Promise<string[] | null> {
    const response = await this.postJson<NaukriQrResponse>(
      `${NAUKRI_LOGIN_BASE_URL}/mfa/launcher/qr`,
      { token },
    );

    if (!response || !Array.isArray(response.qr)) {
      return null;
    }

    return response.qr.filter(
      (frame): frame is string => typeof frame === 'string' && frame.length > 0,
    );
  }

  private async requestStatus(
    token: string,
  ): Promise<NaukriStatusResponse | null> {
    try {
      const response = await fetch(
        `${NAUKRI_LOGIN_BASE_URL}/mfa/launcher/status?token=${encodeURIComponent(token)}`,
        {
          method: 'GET',
          headers: NAUKRI_HEADERS,
          signal: AbortSignal.timeout(15_000),
        },
      );

      if (!response.ok) {
        return null;
      }

      return (await response.json()) as NaukriStatusResponse;
    } catch (error) {
      this.logger.warn(
        `Naukri MFA status request failed: ${error instanceof Error ? error.message : String(error)}`,
      );

      return null;
    }
  }

  private async postJson<TResponse>(
    url: string,
    body: Record<string, unknown>,
    headerOverrides: Record<string, string> = {},
  ): Promise<TResponse | null> {
    try {
      const response = await fetch(url, {
        method: 'POST',
        headers: { ...NAUKRI_HEADERS, ...headerOverrides },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(20_000),
      });

      // Naukri returns 403 for the 8062 MFA response, so parse the body
      // regardless of the status code.
      return (await response.json()) as TResponse;
    } catch (error) {
      this.logger.warn(
        `Naukri request failed url=${url}: ${error instanceof Error ? error.message : String(error)}`,
      );

      return null;
    }
  }

  private async readDeviceIdentity(
    sessionId: string,
  ): Promise<NaukriDeviceIdentity> {
    const facts = await this.runSandboxJson<{
      macAddress?: string;
      systemHostName?: string;
      systemUserName?: string;
    }>({
      sessionId,
      script: DEVICE_FACTS_SCRIPT,
    });

    const identity: NaukriDeviceIdentity = {
      loginAppId: '',
      macAddress: facts?.macAddress ?? '',
      appVersion: NAUKRI_MFA_DEFAULT_APP_VERSION,
      systemHostName: facts?.systemHostName ?? '',
      systemUserName: facts?.systemUserName ?? '',
    };

    const stored = await this.runSandboxJson<{ loginAppId?: string }>({
      sessionId,
      script: READ_LOGIN_APP_ID_SCRIPT,
    });

    if (stored?.loginAppId) {
      return { ...identity, loginAppId: stored.loginAppId };
    }

    // The launcher registers a new device with Naukri and stores the
    // server-assigned loginAppId. Do the same so the account sees one device
    // for both the launcher and this flow.
    const registered = await this.registerDevice(identity);

    if (!registered) {
      return identity;
    }

    await this.runSandboxJson({
      sessionId,
      script: WRITE_LOGIN_APP_ID_SCRIPT.replace('__LOGIN_APP_ID__', registered),
    });

    return { ...identity, loginAppId: registered };
  }

  private async registerDevice(
    identity: NaukriDeviceIdentity,
  ): Promise<string | null> {
    const response = await this.postJson<{ loginAppId?: string }>(
      `${NAUKRI_USER_BASE_URL}/register/app`,
      {
        loginAppId: '',
        macAddress: identity.macAddress,
        loginAppVersion: identity.appVersion,
        hostName: identity.systemHostName,
        userName: identity.systemUserName,
      },
      { SystemId: 'ni' },
    );

    return response?.loginAppId ?? null;
  }

  private async runSandboxJson<TResult>({
    sessionId,
    script,
  }: {
    sessionId: string;
    script: string;
  }): Promise<TResult | null> {
    const encoded = Buffer.from(script, 'utf8').toString('base64');

    const result = await this.computerService.execute(
      {
        action: 'exec',
        command: `echo ${encoded} | base64 -d | python3 -`,
      },
      { sessionId },
    );

    if (result.error || !result.text) {
      return null;
    }

    const jsonLine = result.text
      .split('\n')
      .map((line) => line.trim())
      .find((line) => line.startsWith('{') && line.endsWith('}'));

    if (!jsonLine) {
      return null;
    }

    try {
      return JSON.parse(jsonLine) as TResult;
    } catch {
      return null;
    }
  }
}
