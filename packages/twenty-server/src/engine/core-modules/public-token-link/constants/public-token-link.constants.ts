// 32 random bytes, base64url encoded (43 chars, no padding)
export const PUBLIC_TOKEN_BYTE_LENGTH = 32;

export const PUBLIC_TOKEN_FORMAT = /^[A-Za-z0-9_-]{43}$/;

export const PUBLIC_TOKEN_LINK_DEFAULT_TTL_MS = 15 * 60 * 1000;

export const PUBLIC_TOKEN_LINK_RATE_LIMIT_MAX = 20;

export const PUBLIC_TOKEN_LINK_RATE_LIMIT_WINDOW_MS = 60 * 1000;
