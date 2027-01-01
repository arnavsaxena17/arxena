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
import { extractLinkedinProfileId } from 'src/engine/core-modules/outreach-command/utils/extract-linkedin-profile-id.util';
import {
  getChatSimulationPhone,
  isChatSimulationContextActive,
} from 'src/engine/core-modules/whatsapp-agent/whatsapp-simulation-context';

const TRUTHY = new Set(['true', '1', 'on', 'yes']);

export const isChatSimulationEnabled = (): boolean =>
  process.env.NODE_ENV !== 'production' &&
  (isChatSimulationContextActive() ||
    TRUTHY.has((process.env.CHAT_SIMULATION ?? '').trim().toLowerCase()));

// CHAT_SIMULATION_ALLOWLIST: comma-separated WhatsApp numbers, with country
// code, that get real sends while CHAT_SIMULATION is on.
const isAllowlistedPhone = (phoneNumber?: string | null): boolean => {
  const digits = (phoneNumber ?? '').replace(/\D/g, '');

  if (digits.length < 10) {
    return false;
  }

  return (process.env.CHAT_SIMULATION_ALLOWLIST ?? '')
    .split(',')
    .map((entry) => entry.replace(/\D/g, ''))
    .some(
      (allowed) =>
        allowed === digits ||
        // CRM numbers are often stored without the country code
        (digits.length === 10 && allowed.slice(-10) === digits),
    );
};

// Whether a WhatsApp send to this number is captured instead of sent. A lab
// conversation always carries the phone it speaks as, and stays simulated even
// when that phone is allowlisted.
export const isWhatsappSendSimulated = (
  recipientPhone?: string | null,
): boolean =>
  isChatSimulationEnabled() &&
  (getChatSimulationPhone() !== null || !isAllowlistedPhone(recipientPhone));

// CHAT_SIMULATION_LINKEDIN_ALLOWLIST: comma-separated LinkedIn profile links that
// get real messages and connection requests while CHAT_SIMULATION is on.
export const isLinkedinSendSimulated = (profile?: string | null): boolean => {
  const profileId = extractLinkedinProfileId(profile);

  return (
    isChatSimulationEnabled() &&
    (getChatSimulationPhone() !== null ||
      !profileId ||
      !(process.env.CHAT_SIMULATION_LINKEDIN_ALLOWLIST ?? '')
        .split(',')
        .some((entry) => extractLinkedinProfileId(entry) === profileId))
  );
};

// The lab invents ids for its documents; any other id is a real file on Meta
export const LAB_MEDIA_ID_PREFIX = 'lab_doc_';

export const isSimulatedMediaId = (mediaId: string): boolean =>
  isChatSimulationEnabled() && mediaId.startsWith(LAB_MEDIA_ID_PREFIX);

// Time compression: in the lab a day-long follow-up must not take a day. An hour
// passes in a minute, so a one-hour reminder still comes before a two-day one
// and the candidate has time to answer. Delays up to 5 seconds are kept and
// nothing longer shrinks below 5. The stored timestamps stay real.
export const SIMULATION_TIME_SCALE = 60;
export const SIMULATION_MIN_SCALED_DELAY_MS = 5_000;

export const capSimulationDelay = (delayMs: number): number => {
  const safeDelay = Math.max(0, delayMs);

  return isChatSimulationEnabled()
    ? Math.min(
        safeDelay,
        Math.max(
          // Redis rejects a fractional delay
          Math.round(safeDelay / SIMULATION_TIME_SCALE),
          SIMULATION_MIN_SCALED_DELAY_MS,
        ),
      )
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
