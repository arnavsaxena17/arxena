// The live quiet hours: no candidate messages from 23:00 to 07:00
export const CANDIDATE_SEND_WINDOW_START_HOUR = 7;
export const CANDIDATE_SEND_WINDOW_END_HOUR = 23;

const FALLBACK_TIME_ZONE = 'Asia/Kolkata';

type CandidateWithTimeZone = {
  timeZone?: string | null;
  people?: { timeZone?: string | null } | null;
};

const isValidTimeZone = (timeZone: string): boolean => {
  try {
    new Intl.DateTimeFormat('en-US', { timeZone });

    return true;
  } catch {
    return false;
  }
};

// The candidate's zone when known, else the workspace default
// (DEFAULT_CANDIDATE_TIME_ZONE), else IST, which the check assumed before
export const resolveCandidateTimeZone = (
  candidate: CandidateWithTimeZone | null | undefined,
  workspaceTimeZone: string | null | undefined = process.env
    .DEFAULT_CANDIDATE_TIME_ZONE,
): string =>
  [candidate?.timeZone, candidate?.people?.timeZone, workspaceTimeZone].find(
    (timeZone): timeZone is string =>
      typeof timeZone === 'string' &&
      timeZone.length > 0 &&
      isValidTimeZone(timeZone),
  ) ?? FALLBACK_TIME_ZONE;

export const getHourInTimeZone = (date: Date, timeZone: string): number =>
  Number(
    new Intl.DateTimeFormat('en-US', {
      timeZone,
      hour: '2-digit',
      hourCycle: 'h23',
    }).format(date),
  );

// Replaces server-local getHours(): the server's clock zone said nothing about
// the candidate's
export const isWithinCandidateSendWindow = ({
  timeZone,
  now = new Date(),
  startHour = CANDIDATE_SEND_WINDOW_START_HOUR,
  endHour = CANDIDATE_SEND_WINDOW_END_HOUR,
}: {
  timeZone: string;
  now?: Date;
  startHour?: number;
  endHour?: number;
}): boolean => {
  const hour = getHourInTimeZone(now, timeZone);

  return hour >= startHour && hour < endHour;
};

// How long a message we start has to wait for the window to open; 0 when open
export const getCandidateSendDelayMs = ({
  timeZone,
  now = new Date(),
}: {
  timeZone: string;
  now?: Date;
}): number => {
  if (isWithinCandidateSendWindow({ timeZone, now })) {
    return 0;
  }

  const [hour, minute, second] = new Intl.DateTimeFormat('en-GB', {
    timeZone,
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hourCycle: 'h23',
  })
    .format(now)
    .split(':')
    .map(Number);
  const secondsIntoDay = hour * 3600 + minute * 60 + second;
  const secondsUntilOpen =
    (CANDIDATE_SEND_WINDOW_START_HOUR * 3600 - secondsIntoDay + 86400) % 86400;

  return secondsUntilOpen * 1000;
};
