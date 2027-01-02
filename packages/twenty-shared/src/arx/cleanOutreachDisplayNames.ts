import { toTitleCase } from '../utils/strings/toTitleCase';

// Legal/corporate suffixes only — for message display, not search matching.
// Full DataCleaning.clean_company_names also strips geo/industry tokens and
// lowercases; that is too aggressive for outreach copy.
const CORPORATE_SUFFIXES = new Set([
  'pte',
  'ltd',
  'pvt',
  'llp',
  'llc',
  'limited',
  'private',
  'inc',
  'corp',
  'corporation',
  'co',
  'company',
  'companies',
  'pty',
  'gmbh',
  'plc',
  'sa',
  'ag',
  'incorporated',
  'assoc',
  'association',
]);

// arxena-site NameProcessor titles, plus others seen on Indian profiles
const PERSON_TITLES = new Set([
  'dr',
  'doctor',
  'prof',
  'professor',
  'mr',
  'mrs',
  'ms',
  'ca',
  'miss',
  'shri',
  'smt',
  'er',
  'adv',
  'capt',
  'col',
]);

const normalizeToken = (token: string): string =>
  token.toLowerCase().replace(/\./g, '');

// "Lite Bite Foods Pvt. Ltd." → "Lite Bite Foods"
export const cleanCompanyNameForDisplay = (
  rawCompanyName: string | null | undefined,
): string => {
  if (rawCompanyName == null || typeof rawCompanyName !== 'string') {
    return '';
  }

  const tokens = rawCompanyName
    .trim()
    .replace(/[.,()/]/g, ' ')
    .split(/\s+/)
    .filter((token) => token.length > 0);

  while (tokens.length > 1) {
    const lastToken = normalizeToken(tokens[tokens.length - 1] ?? '');

    if (!CORPORATE_SUFFIXES.has(lastToken)) {
      break;
    }

    tokens.pop();
  }

  if (tokens.length === 0) {
    return '';
  }

  return toTitleCase(tokens.join(' '));
};

// Port of arxena-site NameProcessor: title-case and drop Mr/Dr/etc.
export const cleanPersonNameForDisplay = (
  rawName: string | null | undefined,
): string => {
  if (rawName == null || typeof rawName !== 'string') {
    return '';
  }

  const trimmed = rawName.trim();

  if (trimmed.length === 0) {
    return '';
  }

  const parts = toTitleCase(trimmed)
    .split(/\s+/)
    .filter((part) => part.length > 0);

  while (parts.length > 0) {
    const firstPart = normalizeToken(parts[0] ?? '');

    if (!PERSON_TITLES.has(firstPart)) {
      break;
    }

    parts.shift();
  }

  return parts.join(' ');
};

// Two letters or fewer is an initial or a short form (V, VK, Md)
const isInitials = (word: string): boolean =>
  (word.match(/[\p{L}\p{M}]/gu) ?? []).length <= 2;

// What a person would write after "Hey". Pass the full name: when it starts
// with initials the whole name is used, and "there" when no real name is left.
// "Dr. Ranjit Paliath" → "Ranjit", "V Methu" → "V Methu", "Prof. V" → "there"
export const getGreetingName = (
  fullName: string | null | undefined,
): string => {
  const words = (fullName ?? '')
    .replace(/\./g, '. ')
    .split(/\s+/)
    .filter((word) => /\p{L}/u.test(word))
    .map((word) =>
      word === word.toUpperCase() || word === word.toLowerCase()
        ? word.charAt(0).toUpperCase() + word.slice(1).toLowerCase()
        : word,
    );

  while (words.length > 0 && PERSON_TITLES.has(normalizeToken(words[0]))) {
    words.shift();
  }

  if (words.every(isInitials)) {
    return 'there';
  }

  const name = isInitials(words[0]) ? words.join(' ') : words[0];

  return name.replace(/[.,]+$/, '');
};
