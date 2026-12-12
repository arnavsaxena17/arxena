import { createHmac, timingSafeEqual } from 'crypto';

// The signup link carries the phone number so the browser can bind it to the
// account the user creates. A bare phone number in the URL would let anyone
// bind a number they do not own, which would route that person's future
// WhatsApp messages into the attacker's workspace. The signature makes the
// link unforgeable without storing anything.
const SIGNUP_REF_SIG_HEX_LENGTH = 16;
const MIN_PHONE_DIGITS = 8;
const MAX_PHONE_DIGITS = 15;

const getSignupRefSecret = (): string => {
  const secret =
    process.env.WHATSAPP_SIGNUP_REF_SECRET?.trim() ||
    process.env.APP_SECRET?.trim();

  if (!secret || secret === 'replace_me_with_a_random_string') {
    // Dev fallback — set WHATSAPP_SIGNUP_REF_SECRET or APP_SECRET in prod
    return 'whatsapp-signup-ref-dev-secret';
  }

  return secret;
};

const toDigits = (phoneE164: string): string => phoneE164.replace(/\D/g, '');

const signRef = (ref: string): string =>
  createHmac('sha256', getSignupRefSecret())
    .update(ref)
    .digest('hex')
    .slice(0, SIGNUP_REF_SIG_HEX_LENGTH);

export type WhatsappSignupRef = {
  ref: string;
  sig: string;
};

export const buildWhatsappSignupUrl = ({
  frontendUrl,
  signupRef,
}: {
  frontendUrl: string;
  signupRef: WhatsappSignupRef;
}): string => {
  const normalizedUrl = frontendUrl.trim().replace(/\/$/, '');
  let appUrl = normalizedUrl;

  try {
    const url = new URL(normalizedUrl);

    if (url.hostname === 'arxena.com' || url.hostname === 'www.arxena.com') {
      url.hostname = 'app.arxena.com';
      appUrl = url.origin;
    }
  } catch {
    appUrl = normalizedUrl;
  }

  return `${appUrl}/welcome?ref=${signupRef.ref}&sig=${signupRef.sig}`;
};

export const createWhatsappSignupRef = (
  phoneE164: string,
): WhatsappSignupRef | null => {
  const ref = toDigits(phoneE164);

  if (ref.length < MIN_PHONE_DIGITS || ref.length > MAX_PHONE_DIGITS) {
    return null;
  }

  return { ref, sig: signRef(ref) };
};

// Returns the normalized E.164 phone number, or null when the signature does
// not match the ref.
export const verifyWhatsappSignupRef = ({
  ref,
  sig,
}: {
  ref?: string | null;
  sig?: string | null;
}): string | null => {
  if (typeof ref !== 'string' || typeof sig !== 'string') {
    return null;
  }

  const trimmedRef = ref.trim();
  const trimmedSig = sig.trim().toLowerCase();

  if (
    !/^\d+$/.test(trimmedRef) ||
    trimmedRef.length < MIN_PHONE_DIGITS ||
    trimmedRef.length > MAX_PHONE_DIGITS ||
    trimmedSig.length !== SIGNUP_REF_SIG_HEX_LENGTH ||
    !/^[0-9a-f]+$/.test(trimmedSig)
  ) {
    return null;
  }

  const expectedSig = signRef(trimmedRef);

  try {
    const providedBuffer = Buffer.from(trimmedSig, 'utf8');
    const expectedBuffer = Buffer.from(expectedSig, 'utf8');

    if (
      providedBuffer.length !== expectedBuffer.length ||
      !timingSafeEqual(providedBuffer, expectedBuffer)
    ) {
      return null;
    }
  } catch {
    return null;
  }

  return `+${trimmedRef}`;
};
