const LEGAL_SUFFIX_PATTERN =
  /[\s,]+(private limited|pvt\.? ltd\.?|limited|ltd\.?|inc\.?|llp|llc|gmbh|plc|corp\.?|corporation)$/i;
const MIN_NAME_LENGTH = 3;
const REPLACEMENT = 'the end client';

const escapeRegExp = (value: string): string =>
  value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

const stripLegalSuffix = (name: string): string =>
  name.trim().replace(LEGAL_SUFFIX_PATTERN, '').trim();

export const redactCompanyNames = (text: string, names: string[]): string =>
  names
    .flatMap((name) => [name.trim(), stripLegalSuffix(name)])
    .filter((name) => name.length >= MIN_NAME_LENGTH)
    // The full name goes first, so its suffix is not left behind
    .sort((left, right) => right.length - left.length)
    .reduce(
      (redacted, name) =>
        redacted.replace(
          new RegExp(
            `(?<![\\p{L}\\p{N}])${escapeRegExp(name).replace(/\s+/g, '\\s+')}(?![\\p{L}\\p{N}])`,
            'giu',
          ),
          REPLACEMENT,
        ),
      text,
    );

// Applied to a whole tool result, so a field added later is covered too
export const redactCompanyNamesDeep = <TValue>(
  value: TValue,
  names: string[],
): TValue => {
  if (names.length === 0) {
    return value;
  }

  if (typeof value === 'string') {
    return redactCompanyNames(value, names) as TValue;
  }

  if (Array.isArray(value)) {
    return value.map((item) => redactCompanyNamesDeep(item, names)) as TValue;
  }

  if (value !== null && typeof value === 'object' && !(value instanceof Date)) {
    return Object.fromEntries(
      Object.entries(value).map(([key, item]) => [
        key,
        redactCompanyNamesDeep(item, names),
      ]),
    ) as TValue;
  }

  return value;
};
