import { z } from 'zod';

import { CREDENTIAL_VAULT_FIELD_NAMES } from 'src/engine/core-modules/credential-vault/types/credential-vault.types';

export const RequestCredentialToolInputZodSchema = z.object({
  service: z
    .string()
    .min(1)
    .max(64)
    .describe(
      'Which account the credential is for, e.g. linkedin, naukri, whatsapp, custom',
    ),
  label: z
    .string()
    .min(1)
    .max(255)
    .describe(
      'Short user-facing name, e.g. "Naukri recruiter login". For another account of the same service use a different name ("Naukri – Mumbai team"): the same name replaces the stored login.',
    ),
  fields: z
    .array(z.enum(CREDENTIAL_VAULT_FIELD_NAMES))
    .min(1)
    .describe(
      'Inputs the secure form should ask for. Use username + password for a login, cookie for a session cookie, apiKey for an API key.',
    ),
  reason: z
    .string()
    .max(1000)
    .optional()
    .describe('Why the credential is needed, shown on the secure form'),
});

export const ListCredentialsToolInputZodSchema = z.object({
  service: z
    .string()
    .max(64)
    .optional()
    .describe('Only list credentials for this service'),
});

export const DeleteCredentialToolInputZodSchema = z.object({
  credentialId: z
    .string()
    .uuid()
    .describe('Vault entry id from list_credentials'),
});

export type RequestCredentialToolInput = z.infer<
  typeof RequestCredentialToolInputZodSchema
>;
export type ListCredentialsToolInput = z.infer<
  typeof ListCredentialsToolInputZodSchema
>;
export type DeleteCredentialToolInput = z.infer<
  typeof DeleteCredentialToolInputZodSchema
>;
