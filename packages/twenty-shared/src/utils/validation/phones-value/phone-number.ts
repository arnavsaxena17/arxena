import {
  type CountryCode,
  parsePhoneNumberFromString,
} from 'libphonenumber-js';

import { isValidCountryCode } from './isValidCountryCode';

// Shorter digit strings can be a national number or an international one
// without its "+": 13812345678 is a Chinese mobile and also looks American
const MIN_DIGITS_WITH_COUNTRY_CODE = 12;

type StoredPhones = {
  primaryPhoneNumber?: string | null;
  primaryPhoneCallingCode?: string | null;
  primaryPhoneCountryCode?: string | null;
};

const toDigits = (value: string): string => value.replace(/\D/g, '');

const parseInternational = (value: string): string | null => {
  const parsed = parsePhoneNumberFromString(value);

  return parsed?.isValid() === true ? parsed.number : null;
};

// Reads free text into E.164 (+919820976134). Null means the country is
// unknown or the number is invalid: callers must not guess a country code
export const parsePhone = (
  raw: string | null | undefined,
  defaultCountry?: CountryCode,
): string | null => {
  const trimmed = (raw ?? '').trim().replace(/^00/, '+');

  if (trimmed.startsWith('+')) {
    return parseInternational(trimmed);
  }

  if (defaultCountry !== undefined) {
    const parsed = parsePhoneNumberFromString(trimmed, defaultCountry);

    if (parsed?.isValid() === true) {
      return parsed.number;
    }
  }

  const digits = toDigits(trimmed);

  return digits.length >= MIN_DIGITS_WITH_COUNTRY_CODE
    ? parseInternational(`+${digits}`)
    : null;
};

// The country of a number that arrives without one: uploads, edits, imports
export const DEFAULT_PHONE_COUNTRY: CountryCode = 'IN';

const NATIONAL_NUMBER_LENGTH_WITHOUT_VALID_RANGE = 10;

// Reads a phone a person typed or a file contains into E.164. Unlike
// parsePhone, a number without a country gets the default one
export const parsePhoneInput = (
  raw: string | null | undefined,
  defaultCountry: CountryCode = DEFAULT_PHONE_COUNTRY,
): string | null => {
  const trimmed = (raw ?? '').trim();
  const digits = toDigits(trimmed);

  // 14155552671 is a US number that lost its "+", but also fits an Indian range
  const northAmerican = /^1\d{10}$/.test(trimmed)
    ? parseInternational(`+${trimmed}`)
    : null;
  const e164 = northAmerican ?? parsePhone(raw, defaultCountry);

  if (e164 !== null) {
    return e164;
  }

  if (trimmed.startsWith('+') || digits.length < 8 || /[a-z]/i.test(trimmed)) {
    return null;
  }

  // Number ranges newer than the library still pass when the length is right
  const national = parsePhoneNumberFromString(trimmed, defaultCountry);

  return digits.length <= NATIONAL_NUMBER_LENGTH_WITHOUT_VALID_RANGE &&
    national?.isPossible() === true
    ? national.number
    : null;
};

// The three stored parts of a full number
export const toPhonesField = (
  e164: string,
): {
  primaryPhoneNumber: string;
  primaryPhoneCallingCode: string;
  primaryPhoneCountryCode: string;
} => {
  const parsed = parsePhoneNumberFromString(e164);

  return {
    primaryPhoneNumber: parsed?.nationalNumber ?? '',
    primaryPhoneCallingCode: parsed ? `+${parsed.countryCallingCode}` : '',
    primaryPhoneCountryCode: parsed?.country ?? '',
  };
};

// Reads a stored phones field, which keeps the calling code apart from the
// national number, into E.164
export const phonesFieldToE164 = (
  phones: StoredPhones | null | undefined,
): string | null => {
  const number = (phones?.primaryPhoneNumber ?? '').trim();
  const countryCode = (phones?.primaryPhoneCountryCode ?? '').trim();
  // Older rows hold the calling code in the country code
  const callingCode = toDigits(
    phones?.primaryPhoneCallingCode?.trim() ||
      (countryCode.startsWith('+') ? countryCode : ''),
  );

  if (number === '' || number.startsWith('+')) {
    return parsePhone(number);
  }

  if (callingCode !== '') {
    const parsed = parsePhoneNumberFromString(number, {
      defaultCallingCode: callingCode,
    });

    // The country is known, so a range too new for the library still passes
    return parsed?.isPossible() === true ? parsed.number : null;
  }

  return parsePhone(
    number,
    isValidCountryCode(countryCode) ? countryCode : undefined,
  );
};

// WhatsApp Cloud API recipient: country code and number, digits only
export const toWhatsappDigits = (e164: string): string => toDigits(e164);

export const toWhatsappJid = (e164: string): string =>
  `${toDigits(e164)}@s.whatsapp.net`;

export const isSamePhone = (
  first: string | null | undefined,
  second: string | null | undefined,
): boolean => {
  const firstE164 = parsePhone(first);

  return firstE164 !== null && firstE164 === parsePhone(second);
};

type StoredPhonesWithAdditional = StoredPhones & {
  additionalPhones?: unknown;
};

// WhatsApp and telephony always send the country code, with or without "+"
const readSender = (sender: string) => {
  const digits = toDigits(sender.split('@')[0])
    // WhatsApp still adds the old mobile "1" to Mexican numbers
    .replace(/^521(?=\d{10}$)/, '52');
  const parsed = parsePhoneNumberFromString(`+${digits}`);

  return {
    digits,
    e164: parsed?.isPossible() === true ? parsed.number : null,
    nationalNumber:
      parsed?.isPossible() === true ? parsed.nationalNumber : digits,
  };
};

// Every way a sender's number can sit in a stored number field. Use it to
// narrow a query, then confirm each row with isStoredPhoneOfSender
export const getStoredNumberVariants = (sender: string): string[] => {
  const { digits, nationalNumber } = readSender(sender);

  return digits === ''
    ? []
    : [...new Set([nationalNumber, digits, `+${digits}`])];
};

const isPhoneOfSender = (
  phones: StoredPhones,
  { digits, e164, nationalNumber }: ReturnType<typeof readSender>,
): boolean => {
  const storedE164 = phonesFieldToE164(phones);

  if (storedE164 !== null) {
    return storedE164 === e164;
  }

  // Older rows have no country at all. The whole number has to match, and a
  // row that names another country never does
  const hasCountry =
    toDigits(phones.primaryPhoneCallingCode ?? '') !== '' ||
    (phones.primaryPhoneCountryCode ?? '').trim() !== '';
  const storedDigits = toDigits(phones.primaryPhoneNumber ?? '');

  return (
    !hasCountry &&
    storedDigits !== '' &&
    (storedDigits === nationalNumber || storedDigits === digits)
  );
};

// Whether an incoming number belongs to a stored phones field, including its
// additional phones
export const isStoredPhoneOfSender = (
  phones: StoredPhonesWithAdditional | null | undefined,
  sender: string,
): boolean => {
  const parsedSender = readSender(sender);

  if (!phones || parsedSender.digits === '') {
    return false;
  }

  const additionalPhones = Array.isArray(phones.additionalPhones)
    ? (phones.additionalPhones as Array<{
        number?: string | null;
        callingCode?: string | null;
        countryCode?: string | null;
      }>)
    : [];

  return [
    phones,
    ...additionalPhones.map(({ number, callingCode, countryCode }) => ({
      primaryPhoneNumber: number,
      primaryPhoneCallingCode: callingCode,
      primaryPhoneCountryCode: countryCode,
    })),
  ].some((stored) => isPhoneOfSender(stored, parsedSender));
};
