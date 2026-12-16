import { z } from 'zod';

import { registerEvent } from 'src/engine/core-modules/event-logs/emit/events/workspace-event/track';

export const CREDENTIAL_VAULT_EVENT = 'Credential Vault Event' as const;

export const credentialVaultEventSchema = z.strictObject({
  event: z.literal(CREDENTIAL_VAULT_EVENT),
  properties: z.strictObject({
    action: z.enum(['CREATED', 'USED', 'DELETED', 'REQUESTED', 'FAILED']),
    service: z.string(),
    credentialId: z.string().optional(),
    requestId: z.string().optional(),
  }),
});

export type CredentialVaultTrackEvent = z.infer<
  typeof credentialVaultEventSchema
>;

registerEvent(CREDENTIAL_VAULT_EVENT, credentialVaultEventSchema);
