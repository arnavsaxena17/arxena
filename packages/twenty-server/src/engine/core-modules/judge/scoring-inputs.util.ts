// The structured fields the source transformers write, read into one
// canonical set so code can score them the same way for every source.
//
// Naukri Resdex and Hiring rows carry inferredYearsExperience (years),
// inferredSalary and expectedSalary (rupees a year, 0 when unknown),
// noticePeriod ("2 Months", "15 Days or less"), lastActive (an ISO date),
// profileUpdated (Resdex's last modified, "10 Dec 2026"),
// locationName and preferredLocations ("Pune, Mumbai"). LinkedIn rows carry
// experienceYears, currentTenureMonths and location or city.

export type ScoringInputs = {
  experienceYears?: number;
  // Lakh a year
  currentPayLakh?: number;
  noticeDays?: number;
  lastActiveDays?: number;
  // Where they are now, then where they would go
  locations: string[];
  preferredLocations: string[];
};

const RUPEES_PER_LAKH = 100_000;
const DAYS_PER_MONTH = 30;

const numberOf = (value: unknown): number | undefined => {
  const number =
    typeof value === 'number'
      ? value
      : typeof value === 'string' && value.trim() !== ''
        ? Number(value.replace(/,/g, ''))
        : Number.NaN;

  return Number.isFinite(number) ? number : undefined;
};

const textOf = (value: unknown): string =>
  typeof value === 'string' ? value.trim() : '';

const listOf = (value: unknown): string[] =>
  (Array.isArray(value) ? value.map(textOf) : textOf(value).split(','))
    .map((item) => item.trim())
    .filter((item) => item.length > 0);

// "2 Months", "15 Days or less", "Immediately", "Serving notice period",
// "More than 3 Months"
export const parseNoticeDays = (value: unknown): number | undefined => {
  const direct = numberOf(value);

  if (direct !== undefined) {
    return direct;
  }

  const text = textOf(value).toLowerCase();

  if (text === '') {
    return undefined;
  }

  if (/immediate|^0\b|available now/.test(text)) {
    return 0;
  }

  if (/serving/.test(text)) {
    return 15;
  }

  const match = text.match(/(\d+(?:\.\d+)?)\s*(day|week|month)/);

  if (match === null) {
    return undefined;
  }

  const amount = Number(match[1]);
  const days =
    match[2] === 'day'
      ? amount
      : match[2] === 'week'
        ? amount * 7
        : amount * DAYS_PER_MONTH;

  // "More than 3 Months" is at least a month past the number
  return /more than|above|over/.test(text) ? days + DAYS_PER_MONTH : days;
};

export const parseDaysSince = (
  value: unknown,
  now: Date = new Date(),
): number | undefined => {
  const text = textOf(value);

  if (text === '') {
    return undefined;
  }

  const time = Date.parse(text);

  if (!Number.isFinite(time)) {
    return undefined;
  }

  return Math.max(0, Math.floor((now.getTime() - time) / 86_400_000));
};

// Pay is stored in rupees; a figure under 1,000 is already in lakh
export const parsePayLakh = (value: unknown): number | undefined => {
  const number = numberOf(value);

  if (number === undefined || number <= 0) {
    return undefined;
  }

  return number >= 1000 ? number / RUPEES_PER_LAKH : number;
};

export const extractScoringInputs = (
  otherFields: Record<string, unknown> | undefined,
  options: { location?: string; now?: Date } = {},
): ScoringInputs => {
  const fields = otherFields ?? {};
  const years = [
    fields.inferredYearsExperience,
    fields.inferred_years_experience,
    fields.experienceYears,
  ]
    .map(numberOf)
    .find((value) => value !== undefined && value >= 0);
  const pay = parsePayLakh(fields.inferredSalary);
  const notice = parseNoticeDays(fields.noticePeriod ?? fields.notice_period);
  // Updating a profile is activity too: the fresher of the two dates counts
  const activeDays = [
    parseDaysSince(fields.lastActive ?? fields.last_seen, options.now),
    parseDaysSince(fields.profileUpdated, options.now),
  ].filter((days): days is number => days !== undefined);
  const lastActive =
    activeDays.length > 0 ? Math.min(...activeDays) : undefined;
  const locations = [
    textOf(fields.locationName),
    textOf(fields.location),
    textOf(fields.city),
    textOf(options.location),
  ].filter(
    (location, index, all) =>
      location !== '' && all.indexOf(location) === index,
  );

  return {
    ...(years !== undefined && { experienceYears: years }),
    ...(pay !== undefined && { currentPayLakh: pay }),
    ...(notice !== undefined && { noticeDays: notice }),
    ...(lastActive !== undefined && { lastActiveDays: lastActive }),
    locations,
    preferredLocations: listOf(
      fields.preferredLocations ?? fields.preferred_locations,
    ),
  };
};
