// Single kill switch for all chat traffic (WhatsApp, LinkedIn, email).
//
// CHAT_KILL_SWITCH accepts:
//   unset / '' / 'false' / '0' / 'off'  -> nothing killed (default)
//   'true' / '1' / 'on' / 'all'         -> kill every scope
//   comma-separated scopes              -> kill only those scopes
//
// Scopes:
//   outbound -> stop sending messages/attachments/JDs to candidates
//   inbound  -> stop processing inbound webhooks (still ACK 200 so Meta/Unipile
//               do not retry-storm us)
//   agent    -> stop the Ask-AI agent lane (inbound handling + replies)
//
// Read at call time (not cached at boot) so flipping the env var and restarting
// pm2 is enough to stop traffic.

export type ChatKillSwitchScope = 'outbound' | 'inbound' | 'agent';

const ALL_SCOPES: ChatKillSwitchScope[] = ['outbound', 'inbound', 'agent'];

const TRUTHY = new Set(['true', '1', 'on', 'yes', 'all', '*']);

const parseScopes = (raw: string | undefined): Set<ChatKillSwitchScope> => {
  const value = raw?.trim().toLowerCase();

  if (!value) {
    return new Set();
  }

  if (TRUTHY.has(value)) {
    return new Set(ALL_SCOPES);
  }

  const scopes = new Set<ChatKillSwitchScope>();

  for (const part of value.split(',')) {
    const scope = part.trim();

    if ((ALL_SCOPES as string[]).includes(scope)) {
      scopes.add(scope as ChatKillSwitchScope);
    }
  }

  return scopes;
};

export const getChatKillSwitchScopes = (): Set<ChatKillSwitchScope> =>
  parseScopes(process.env.CHAT_KILL_SWITCH);

export const isChatKilled = (scope: ChatKillSwitchScope): boolean =>
  getChatKillSwitchScopes().has(scope);

// For the health readout: what the switch currently resolves to.
export const describeChatKillSwitch = () => {
  const scopes = getChatKillSwitchScopes();

  return {
    raw: process.env.CHAT_KILL_SWITCH ?? null,
    killed: scopes.size > 0,
    scopes: {
      outbound: scopes.has('outbound'),
      inbound: scopes.has('inbound'),
      agent: scopes.has('agent'),
    },
  };
};
