import { z } from 'zod';

export const StartNaukriMfaLoginToolInputZodSchema = z.object({
  credentialId: z
    .string()
    .uuid()
    .optional()
    .describe(
      'Vault credential id from list_credentials for the Naukri recruiter login. When omitted, the latest stored credential for service "naukri" is used.',
    ),
});

export const CheckNaukriMfaLoginToolInputZodSchema = z.object({
  shareToken: z
    .string()
    .optional()
    .describe(
      'The token from the scan link returned by start_naukri_mfa_login. When omitted, the latest Naukri MFA session in this conversation is checked.',
    ),
  waitSeconds: z
    .number()
    .int()
    .min(0)
    .max(30)
    .optional()
    .describe(
      'How long to wait for the recruiter to scan before returning PENDING. Defaults to 20 seconds.',
    ),
});

export type StartNaukriMfaLoginToolInput = z.infer<
  typeof StartNaukriMfaLoginToolInputZodSchema
>;
export type CheckNaukriMfaLoginToolInput = z.infer<
  typeof CheckNaukriMfaLoginToolInputZodSchema
>;
