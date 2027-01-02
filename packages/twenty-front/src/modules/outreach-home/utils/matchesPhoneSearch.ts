const PHONE_QUERY_PATTERN = /^[\d\s+().-]+$/;
// Shorter numbers would match most phones by chance
const MIN_PHONE_QUERY_DIGITS = 4;
const MIN_FULL_PHONE_DIGITS = 10;

const toDigits = (value: string): string => value.replace(/\D/g, '');

export const matchesPhoneSearch = (
  phone: string | undefined,
  query: string,
): boolean => {
  if (!PHONE_QUERY_PATTERN.test(query)) {
    return false;
  }

  // A leading 0 or 00 is a dialling prefix, never part of the saved number
  const queryDigits = toDigits(query).replace(/^0+/, '');
  const phoneDigits = toDigits(phone ?? '').replace(/^0+/, '');

  if (queryDigits.length < MIN_PHONE_QUERY_DIGITS) {
    return false;
  }

  return (
    phoneDigits.includes(queryDigits) ||
    // Some numbers are saved without their country code
    (phoneDigits.length >= MIN_FULL_PHONE_DIGITS &&
      queryDigits.endsWith(phoneDigits))
  );
};
