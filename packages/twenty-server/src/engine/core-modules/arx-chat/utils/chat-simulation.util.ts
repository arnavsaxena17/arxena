// Chat simulation: run a candidate conversation without touching a real
// transport (Meta Cloud API, Unipile, LinkedIn, email).
//
//   CHAT_SIMULATION accepts:
//     unset / '' / 'false' / '0' / 'off'  -> real sends (default)
//     'true' / '1' / 'on' / 'yes'         -> outbound sends are captured instead
//
// When on, MessagingControls.sendWhatsappMessage writes the outbound row to
// chatMessage and returns success without calling a provider, so the whole
// transcript stays in the CRM where the UI and the candidate lane already read
// it. Inbound is unaffected: the simulator endpoint feeds candidate replies
// through the same code path a webhook uses.
//
// Refused in production on purpose. A stray env var must never be able to
// silence outbound traffic on a live workspace.
//
// Read at call time (not cached at boot) so flipping the env var and restarting
// pm2 is enough.
import { isWhatsappSimulationActive } from 'src/engine/core-modules/whatsapp-agent/whatsapp-simulation-context';

const TRUTHY = new Set(['true', '1', 'on', 'yes']);

export const isChatSimulationEnabled = (): boolean =>
  process.env.NODE_ENV !== 'production' &&
  (isWhatsappSimulationActive() ||
    TRUTHY.has((process.env.CHAT_SIMULATION ?? '').trim().toLowerCase()));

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
