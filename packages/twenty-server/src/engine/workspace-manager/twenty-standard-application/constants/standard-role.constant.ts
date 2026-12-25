export const STANDARD_ROLE = {
  admin: { universalIdentifier: '20202020-02c2-43f2-b94d-cab1f2b532eb' },
  client: { universalIdentifier: '20202020-c11e-4b7a-9d35-6f0a8e21c4d7' },
} as const satisfies Record<string, { universalIdentifier: string }>;
