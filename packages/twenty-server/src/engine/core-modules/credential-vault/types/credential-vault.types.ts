import { type CredentialVaultEntryKind } from 'src/engine/core-modules/credential-vault/entities/credential-vault-entry.entity';

// Inputs the secure form can render. Anything not in this list is rejected so
// a tool cannot ask the user for an arbitrary field.
export const CREDENTIAL_VAULT_FIELD_NAMES = [
  'username',
  'password',
  'cookie',
  'otp',
  'apiKey',
  'phone',
] as const;

export type CredentialVaultFieldName =
  (typeof CREDENTIAL_VAULT_FIELD_NAMES)[number];

export const CREDENTIAL_VAULT_FIELD_LABELS: Record<
  CredentialVaultFieldName,
  string
> = {
  username: 'Username or email',
  password: 'Password',
  cookie: 'Session cookie',
  otp: 'One-time code',
  apiKey: 'API key',
  phone: 'Phone number',
};

// Fields whose value must never be echoed back to the browser.
export const CREDENTIAL_VAULT_SECRET_FIELDS: ReadonlySet<CredentialVaultFieldName> =
  new Set(['password', 'cookie', 'otp', 'apiKey']);

export type CredentialVaultPayload = Partial<
  Record<CredentialVaultFieldName, string>
>;

export type CredentialVaultEntryMetadata = {
  id: string;
  service: string;
  label: string;
  accountIdentifier: string | null;
  kind: CredentialVaultEntryKind;
  status: string;
  lastUsedAt: Date | null;
  lastValidatedAt: Date | null;
  expiresAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
  isShared: boolean;
};

export const deriveCredentialKind = (
  fields: CredentialVaultFieldName[],
): CredentialVaultEntryKind => {
  if (fields.includes('cookie')) {
    return 'COOKIE' as CredentialVaultEntryKind;
  }

  if (fields.includes('apiKey')) {
    return 'API_KEY' as CredentialVaultEntryKind;
  }

  return 'PASSWORD' as CredentialVaultEntryKind;
};

export const deriveAccountIdentifier = (
  payload: CredentialVaultPayload,
): string | null => {
  const candidate = payload.username ?? payload.phone ?? null;

  return candidate && candidate.trim() !== '' ? candidate.trim() : null;
};
