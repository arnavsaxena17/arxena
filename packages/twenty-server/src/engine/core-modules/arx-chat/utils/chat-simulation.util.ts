// Chat simulation: run conversations without touching a real transport (Meta
// Cloud API, Unipile, LinkedIn, email).
//
//   CHAT_SIMULATION accepts:
//     unset / '' / 'false' / '0' / 'off'  -> real sends (default)
//     'true' / '1' / 'on' / 'yes'         -> outbound sends are captured instead
//
// When on, outbound sends are written to the same CRM tables a delivered
// message uses and no provider is called, so the whole transcript stays in the
// CRM where the UI and the lanes already read it. Inbound is fed through the
// same code path a webhook uses by the Conversation Lab.
//
// Refused in production on purpose. A stray env var must never be able to
// silence outbound traffic on a live workspace.
//
// Read at call time (not cached at boot) so flipping the env var and restarting
// pm2 is enough.
import { isChatSimulationContextActive } from 'src/engine/core-modules/whatsapp-agent/whatsapp-simulation-context';

const TRUTHY = new Set(['true', '1', 'on', 'yes']);

export const isChatSimulationEnabled = (): boolean =>
  process.env.NODE_ENV !== 'production' &&
  (isChatSimulationContextActive() ||
    TRUTHY.has((process.env.CHAT_SIMULATION ?? '').trim().toLowerCase()));

// Time compression: in the lab a day-long follow-up must not take a day. Every
// delayed job goes through this, so a wake-up, a debounce or a wait_for_duration
// fires within seconds while the stored timestamps stay real.
export const SIMULATION_MAX_DELAY_MS = 5_000;

export const capSimulationDelay = (delayMs: number): number => {
  const safeDelay = Math.max(0, delayMs);

  return isChatSimulationEnabled()
    ? Math.min(safeDelay, SIMULATION_MAX_DELAY_MS)
    : safeDelay;
};

// For the health readout: what the flag currently resolves to, and why.
export const describeChatSimulation = () => {
  const raw = process.env.CHAT_SIMULATION ?? null;
  const requested = TRUTHY.has((raw ?? '').trim().toLowerCase());
  const isProduction = process.env.NODE_ENV === 'production';

  return {
    raw,
    enabled: isChatSimulationEnabled(),
    refusedInProduction: requested && isProduction,
  };
};
