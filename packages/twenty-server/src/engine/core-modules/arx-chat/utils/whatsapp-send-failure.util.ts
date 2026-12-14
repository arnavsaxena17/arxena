// Meta accepts a free-form message and only rejects it later, on the status
// webhook. The rejection carries a numeric code; the code is the only thing
// that tells us whether a template retry can work, so it is classified here
// rather than left as a bare "failed".
export type WhatsappSendFailureReason =
  // 131047: more than 24h since the recipient last wrote. A template is the
  // only way through.
  | 'reengagement_window_closed'
  // 131026: the recipient cannot receive messages (not on WhatsApp, or the
  // number is not valid for this account).
  | 'undeliverable'
  // 131048 / 131056: sending too fast, or the pair is throttled.
  | 'rate_limited'
  // 131049: Meta chose not to deliver a marketing message.
  | 'marketing_limited'
  | 'unknown';

export type WhatsappSendFailure = {
  reason: WhatsappSendFailureReason;
  // Meta's numeric code, kept so an unclassified failure is still diagnosable
  code: number | null;
  // Meta's human-readable detail, shown to the recruiter
  detail: string;
};

// The subset of the webhook status error shape we read. Meta sends an array,
// but only the first entry is meaningful for a single message.
export type WhatsappStatusError = {
  code?: number | string | null;
  title?: string | null;
  message?: string | null;
  error_data?: { details?: string | null } | null;
};

const REASON_BY_CODE: Record<number, WhatsappSendFailureReason> = {
  131047: 'reengagement_window_closed',
  131026: 'undeliverable',
  131048: 'rate_limited',
  131056: 'rate_limited',
  131049: 'marketing_limited',
};

const toCode = (value: unknown): number | null => {
  if (typeof value === 'number' && Number.isFinite(value)) {
    return value;
  }

  if (typeof value === 'string' && value.trim().length > 0) {
    const parsed = Number(value.trim());

    return Number.isFinite(parsed) ? parsed : null;
  }

  return null;
};

export const classifyWhatsappSendFailure = (
  error: WhatsappStatusError | null | undefined,
): WhatsappSendFailure => {
  const code = toCode(error?.code);
  const detail =
    error?.error_data?.details?.trim() ||
    error?.message?.trim() ||
    error?.title?.trim() ||
    '';

  if (code === null) {
    return { reason: 'unknown', code: null, detail };
  }

  return {
    reason: REASON_BY_CODE[code] ?? 'unknown',
    code,
    detail,
  };
};

// Only a closed window is recoverable by sending an approved template. Every
// other reason would fail the same way again, so the caller must not retry.
export const isTemplateRetryableFailure = (
  failure: WhatsappSendFailure,
): boolean => failure.reason === 'reengagement_window_closed';

// One line for the recruiter, in their words rather than Meta's code.
export const describeWhatsappSendFailure = (
  failure: WhatsappSendFailure,
): string => {
  switch (failure.reason) {
    case 'reengagement_window_closed':
      return 'The candidate has not replied in 24 hours, so WhatsApp only allows an approved template.';
    case 'undeliverable':
      return 'WhatsApp could not deliver to this number. It may not be on WhatsApp.';
    case 'rate_limited':
      return 'WhatsApp is rate limiting this number. Try again shortly.';
    case 'marketing_limited':
      return 'WhatsApp chose not to deliver this message.';
    case 'unknown':
      return failure.detail
        ? `WhatsApp rejected the message: ${failure.detail}`
        : 'WhatsApp rejected the message.';
  }
};
