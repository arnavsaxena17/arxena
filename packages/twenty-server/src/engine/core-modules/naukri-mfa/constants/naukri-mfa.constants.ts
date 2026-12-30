export const NAUKRI_LOGIN_BASE_URL =
  'https://www.naukri.com/cloudgateway-mnr/recruiter-login-services/v0';

export const NAUKRI_USER_BASE_URL =
  'https://www.naukri.com/cloudgateway-mnr/recruiter-user-services/v0';

// The launcher cycles the three QR frames every 300 ms and the code is valid
// for 5 minutes. The scan page mirrors both so the phone app sees the same
// sequence it would see in the launcher.
export const NAUKRI_MFA_QR_FRAME_DURATION_MS = 300;
export const NAUKRI_MFA_QR_EXPIRY_SECONDS = 300;

// The page polls every 5 s (12/min, under the 20/min public rate limit);
// Naukri is asked at most once per 5 s per token.
export const NAUKRI_MFA_STATUS_CACHE_MS = 5_000;
export const NAUKRI_MFA_STATUS_POLL_INTERVAL_MS = 5_000;

// Naukri locks the account for an hour after about five logins in a row, so
// ours stop well before that. A completed login clears the count.
export const NAUKRI_LOGIN_MAX_ATTEMPTS = 2;
export const NAUKRI_LOGIN_ATTEMPT_WINDOW_MS = 60 * 60_000;

export const NAUKRI_MFA_DEFAULT_APP_VERSION = '1.1.20';

export const NAUKRI_MFA_LAUNCHER_CONFIG_PATH =
  '/home/user/.config/Naukri Launcher/config.json';

// Naukri's desktop login returns 8062 when the account has MFA enabled.
export const NAUKRI_MFA_REQUIRED_ERROR_CODE = 8062;

// OTP-based desktop login codes. The launcher handles these with a 6-digit
// code; this flow only covers the QR MFA path.
export const NAUKRI_OTP_ERROR_CODES = new Set([8015, 8018, 8019]);

export const NAUKRI_MFA_TERMINAL_STATUSES = new Set([
  'SUCCESS',
  'EXPIRED',
  'SESSION_TIMEOUT',
  'ERROR',
  'LIMIT_EXHAUST',
]);
