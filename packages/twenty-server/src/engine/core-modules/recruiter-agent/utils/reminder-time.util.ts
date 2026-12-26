const MINUTE_MS = 60 * 1000;
const MAX_AHEAD_MS = 365 * 24 * 60 * MINUTE_MS;

// Without an offset the server's own zone would be used, and the reminder
// would fire hours off
const HAS_TIME_ZONE = /(?:Z|[+-]\d{2}:?\d{2})$/i;

export type ReminderTimeInput = {
  inMinutes?: number | null;
  at?: string | null;
};

// Shared by the three chats, so a reminder time means the same in each. The
// error is written for the model, which can correct the call.
export const resolveReminderTime = (
  { inMinutes, at }: ReminderTimeInput,
  now: number = Date.now(),
): { at: Date } | { error: string } => {
  const hasMinutes = inMinutes !== undefined && inMinutes !== null;

  if (hasMinutes === !!at) {
    return { error: 'Give either inMinutes or at, not both.' };
  }

  if (at && !HAS_TIME_ZONE.test(at.trim())) {
    return {
      error: `"${at}" needs a time zone offset, e.g. 2027-01-05T10:00:00+05:30.`,
    };
  }

  const time = at
    ? new Date(at.trim()).getTime()
    : now + Number(inMinutes) * MINUTE_MS;

  if (!Number.isFinite(time)) {
    return { error: `"${at ?? inMinutes}" is not a valid time.` };
  }

  if (time <= now) {
    return { error: 'The reminder time is in the past.' };
  }

  if (time - now > MAX_AHEAD_MS) {
    return { error: 'A reminder can be at most a year ahead.' };
  }

  return { at: new Date(time) };
};
