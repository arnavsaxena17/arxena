const NIGHT_BEFORE_REMINDER_HOUR = 20;

// 20:00 local time on the day before the interview, in the interview's zone
export const computeNightBefore = (start: Date, timeZone: string): Date => {
  const localDate = new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(start);
  const [year, month, day] = localDate.split('-').map(Number);
  // Guess in UTC, then correct by the zone's offset at that moment
  const guess = new Date(
    Date.UTC(year, month - 1, day - 1, NIGHT_BEFORE_REMINDER_HOUR, 0, 0),
  );
  const offsetMs = getTimeZoneOffsetMs(guess, timeZone);

  return new Date(guess.getTime() - offsetMs);
};

const getTimeZoneOffsetMs = (date: Date, timeZone: string): number => {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone,
    hourCycle: 'h23',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  }).formatToParts(date);
  const value = (type: string) =>
    Number(parts.find((part) => part.type === type)?.value ?? 0);
  const asUtc = Date.UTC(
    value('year'),
    value('month') - 1,
    value('day'),
    value('hour'),
    value('minute'),
    value('second'),
  );

  return asUtc - date.getTime();
};
