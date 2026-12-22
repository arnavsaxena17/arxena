const FOUND_BY_LOOKUP = 'find_people_by_company';
const MAX_ABOUT_LENGTH = 600;

type RowFields = Record<string, unknown> | undefined;

const text = (value: unknown): string =>
  typeof value === 'string' ? value.trim() : '';

export const isFoundByLookup = (otherFields: RowFields): boolean =>
  otherFields?.foundVia === FOUND_BY_LOOKUP;

// The lookup stores a person's public profile, not a listing text. Its years
// count only the jobs shown, so they prove a minimum and never a shortfall.
export const describePublicProfile = (otherFields: RowFields): string => {
  if (!isFoundByLookup(otherFields)) {
    return '';
  }

  const profile = (otherFields?.profile ?? {}) as Record<string, unknown>;
  const years = otherFields?.experienceYears;
  const facts: Array<[string, string]> = [
    ['Headline', text(profile.headline)],
    ['Jobs shown', text(profile.experience)],
    ['Education', text(profile.education)],
    ['About', text(profile.about).slice(0, MAX_ABOUT_LENGTH)],
  ];

  return [
    typeof years === 'number' && years > 0
      ? `Public profile shows at least ${years} years of work; earlier jobs may be missing.`
      : 'Total experience is not shown on the public profile.',
    ...facts
      .filter(([, value]) => value !== '')
      .map(([label, value]) => `${label}: ${value}.`),
  ].join(' ');
};
