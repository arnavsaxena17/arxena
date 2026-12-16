// Defense in depth: the prompt tells the model not to accept credentials, but
// a user can still paste one. Redact it before the message is persisted or
// sent to the model so the secret never lands in the DB or LLM logs.

const LABELED_SECRET_PATTERN =
  /\b(password|passwd|pwd|pass|api[_\s-]?key|secret|token|cookie|otp|pin)\b\s*[:=]\s*("[^"]*"|'[^']*'|\S+)/gi;

// Long opaque strings that look like session cookies or API tokens.
const OPAQUE_TOKEN_PATTERN =
  /\b(?:li_at|li_a|JSESSIONID|connect\.sid|sessionid|csrftoken|access_token|refresh_token)\s*=\s*[^;\s]+/gi;

const JWT_PATTERN = /\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\b/g;

const LONG_TOKEN_PATTERN = /\b[A-Za-z0-9_-]{40,}\b/g;

const REDACTED = '[REDACTED]';

export type CredentialScrubResult = {
  text: string;
  detected: boolean;
};

export const scrubCredentialsFromText = (text: string): CredentialScrubResult => {
  let detected = false;
  let scrubbed = text;

  scrubbed = scrubbed.replace(
    LABELED_SECRET_PATTERN,
    (_match, label: string) => {
      detected = true;

      return `${label}: ${REDACTED}`;
    },
  );

  scrubbed = scrubbed.replace(OPAQUE_TOKEN_PATTERN, (match) => {
    detected = true;
    const [name] = match.split('=');

    return `${name}=${REDACTED}`;
  });

  scrubbed = scrubbed.replace(JWT_PATTERN, () => {
    detected = true;

    return REDACTED;
  });

  scrubbed = scrubbed.replace(LONG_TOKEN_PATTERN, (match) => {
    // Only treat a long token as a secret when it has mixed character classes;
    // a long slug or URL path is not a credential.
    const hasDigit = /\d/.test(match);
    const hasLetter = /[A-Za-z]/.test(match);

    if (!hasDigit || !hasLetter) {
      return match;
    }

    detected = true;

    return REDACTED;
  });

  return { text: scrubbed, detected };
};

export const CREDENTIAL_SCRUB_NOTICE =
  'I cannot take passwords, cookies, API keys or OTPs in chat. I removed the value you sent. I will send you a secure link to store it instead.';
