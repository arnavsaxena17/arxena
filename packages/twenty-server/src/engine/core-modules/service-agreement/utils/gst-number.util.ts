const GST_NUMBER_PATTERN = /\b\d{2}[A-Z]{5}\d{4}[A-Z][1-9A-Z]Z[0-9A-Z]\b/g;
const CHECK_CHARACTERS = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ';

export const normalizeGstNumber = (value: string): string =>
  value.replace(/\s/g, '').toUpperCase();

// The last character is a check digit over the first 14, so a mistyped number
// is caught without a lookup
export const isValidGstNumber = (value: string): boolean => {
  const gstNumber = normalizeGstNumber(value);

  if (!new RegExp(`^${GST_NUMBER_PATTERN.source}$`).test(gstNumber)) {
    return false;
  }

  const sum = [...gstNumber.slice(0, 14)].reduce((total, character, index) => {
    const product =
      CHECK_CHARACTERS.indexOf(character) * (index % 2 === 0 ? 1 : 2);

    return total + Math.floor(product / 36) + (product % 36);
  }, 0);

  return CHECK_CHARACTERS[(36 - (sum % 36)) % 36] === gstNumber[14];
};

export const findGstNumbers = (text: string): string[] => [
  ...new Set(
    (text.toUpperCase().match(GST_NUMBER_PATTERN) ?? []).filter(
      isValidGstNumber,
    ),
  ),
];
