export type NaukriMfaStatus =
  | 'PENDING'
  | 'SUCCESS'
  | 'EXPIRED'
  | 'SESSION_TIMEOUT'
  | 'ERROR'
  | 'LIMIT_EXHAUST';

export type NaukriMfaSession = {
  workspaceId: string;
  workspaceMemberId: string | null;
  threadId: string | null;
  // The stored login being signed in, so approval opens in its own desktop
  naukriAccountId?: string;
  // Naukri's short-lived MFA token from the 8062 login response. It is the
  // only credential the status endpoint needs.
  naukriToken: string;
  // The three base64 frames exactly as Naukri returned them. The scan page
  // wraps each one in { timestamp, data } the same way the launcher does.
  frames: string[];
  status: NaukriMfaStatus;
  createdAt: number;
  expiresAt: number;
  // Populated on SUCCESS so the agent can open the logged-in portal.
  loginUrl?: string;
  secureToken?: string;
  companyId?: string;
  userId?: string;
  username?: string;
};

export type NaukriDesktopLoginResult =
  | {
      outcome: 'MFA_REQUIRED';
      token: string;
      registeredMobileNumber?: string;
    }
  | {
      outcome: 'LOGGED_IN';
      loginUrl?: string;
      secureToken?: string;
      companyId?: string;
      userId?: string;
      username?: string;
    }
  | {
      outcome: 'OTP_REQUIRED';
      errorCode: number;
      message: string;
    }
  | {
      outcome: 'FAILED';
      errorCode?: number;
      message: string;
    };
