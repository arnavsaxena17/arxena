import { createHash, randomBytes } from 'crypto';

import {
  PUBLIC_TOKEN_BYTE_LENGTH,
  PUBLIC_TOKEN_FORMAT,
} from 'src/engine/core-modules/public-token-link/constants/public-token-link.constants';

export const generatePublicToken = (): string =>
  randomBytes(PUBLIC_TOKEN_BYTE_LENGTH).toString('base64url');

// Only the hash is persisted; the raw token lives in the link we hand out.
export const hashPublicToken = (token: string): string =>
  createHash('sha256').update(token).digest('hex');

export const isValidPublicTokenFormat = (token: string): boolean =>
  PUBLIC_TOKEN_FORMAT.test(token);
