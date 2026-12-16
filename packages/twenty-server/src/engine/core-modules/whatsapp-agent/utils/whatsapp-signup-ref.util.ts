import { createHmac, timingSafeEqual } from 'crypto';

// The signup link carries the phone number so the browser can bind it to the
// account the user creates. A bare phone number in the URL would let anyone
// bind a number they do not own, which would route that person's future
// WhatsApp messages into the attacker's workspace. The signature makes the
// link unforgeable without storing anything.
const SIGNUP_REF_SIG_HEX_LENGTH = 16;
const MIN_PHONE_DIGITS = 8;
const MAX_PHONE_DIGITS = 15;

// Client signup refs carry the workspace and role in addition to the phone, so
// the binding can provision a CLIENT_TYPE member and a clientContact row. The
// prefix keeps them distinguishable from the legacy digits-only recruiter ref.
const CLIENT_REF_PREFIX = 'c1.';
const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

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

export type WhatsappSignupRole = 'recruiter' | 'client';

export type WhatsappSignupRefPayload = {
  phoneE164: string;
  role: WhatsappSignupRole;
  workspaceId: string | null;
  companyId: string | null;
  projectId: string | null;
};

type ClientRefPayload = {
  p: string;
  r: 'client';
  w?: string;
  c?: string;
  m?: string;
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

  return `${appUrl}/welcome?ref=${encodeURIComponent(signupRef.ref)}&sig=${signupRef.sig}`;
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

// A client signup ref carries the workspace the contact belongs to and the
// optional company/project, so the binding can provision the client role
// without trusting anything the browser sends.
export const createClientWhatsappSignupRef = ({
  phoneE164,
  workspaceId,
  companyId,
  projectId,
}: {
  phoneE164: string;
  workspaceId?: string | null;
  companyId?: string | null;
  projectId?: string | null;
}): WhatsappSignupRef | null => {
  const digits = toDigits(phoneE164);

  if (
    digits.length < MIN_PHONE_DIGITS ||
    digits.length > MAX_PHONE_DIGITS ||
    (workspaceId != null && !UUID_PATTERN.test(workspaceId))
  ) {
    return null;
  }

  const payload: ClientRefPayload = {
    p: digits,
    r: 'client',
    ...(workspaceId ? { w: workspaceId } : {}),
    ...(companyId && UUID_PATTERN.test(companyId) ? { c: companyId } : {}),
    ...(projectId && UUID_PATTERN.test(projectId) ? { m: projectId } : {}),
  };

  const ref = `${CLIENT_REF_PREFIX}${Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url')}`;

  return { ref, sig: signRef(ref) };
};

const verifySignature = (ref: string, sig: string): boolean => {
  const trimmedSig = sig.trim().toLowerCase();

  if (
    trimmedSig.length !== SIGNUP_REF_SIG_HEX_LENGTH ||
    !/^[0-9a-f]+$/.test(trimmedSig)
  ) {
    return false;
  }

  const expectedSig = signRef(ref);

  try {
    const providedBuffer = Buffer.from(trimmedSig, 'utf8');
    const expectedBuffer = Buffer.from(expectedSig, 'utf8');

    return (
      providedBuffer.length === expectedBuffer.length &&
      timingSafeEqual(providedBuffer, expectedBuffer)
    );
  } catch {
    return false;
  }
};

const parseClientRef = (ref: string): ClientRefPayload | null => {
  try {
    const decoded = Buffer.from(
      ref.slice(CLIENT_REF_PREFIX.length),
      'base64url',
    ).toString('utf8');
    const parsed = JSON.parse(decoded) as Partial<ClientRefPayload>;

    if (
      typeof parsed?.p !== 'string' ||
      !/^\d+$/.test(parsed.p) ||
      parsed.p.length < MIN_PHONE_DIGITS ||
      parsed.p.length > MAX_PHONE_DIGITS ||
      parsed.r !== 'client' ||
      (parsed.w !== undefined &&
        (typeof parsed.w !== 'string' || !UUID_PATTERN.test(parsed.w)))
    ) {
      return null;
    }

    if (parsed.c !== undefined && !UUID_PATTERN.test(parsed.c)) {
      return null;
    }

    if (parsed.m !== undefined && !UUID_PATTERN.test(parsed.m)) {
      return null;
    }

    return parsed as ClientRefPayload;
  } catch {
    return null;
  }
};

// Returns the full payload for either ref shape, or null when the signature
// does not match the ref.
export const verifyWhatsappSignupRefPayload = ({
  ref,
  sig,
}: {
  ref?: string | null;
  sig?: string | null;
}): WhatsappSignupRefPayload | null => {
  if (typeof ref !== 'string' || typeof sig !== 'string') {
    return null;
  }

  const trimmedRef = ref.trim();

  if (trimmedRef.length === 0 || !verifySignature(trimmedRef, sig)) {
    return null;
  }

  if (trimmedRef.startsWith(CLIENT_REF_PREFIX)) {
    const payload = parseClientRef(trimmedRef);

    if (!payload) {
      return null;
    }

    return {
      phoneE164: `+${payload.p}`,
      role: 'client',
      workspaceId: payload.w ?? null,
      companyId: payload.c ?? null,
      projectId: payload.m ?? null,
    };
  }

  if (
    !/^\d+$/.test(trimmedRef) ||
    trimmedRef.length < MIN_PHONE_DIGITS ||
    trimmedRef.length > MAX_PHONE_DIGITS
  ) {
    return null;
  }

  return {
    phoneE164: `+${trimmedRef}`,
    role: 'recruiter',
    workspaceId: null,
    companyId: null,
    projectId: null,
  };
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
  return verifyWhatsappSignupRefPayload({ ref, sig })?.phoneE164 ?? null;
};
