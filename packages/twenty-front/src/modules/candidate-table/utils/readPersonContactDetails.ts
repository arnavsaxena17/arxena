import { isNonEmptyString, isObject } from '@sniptt/guards';
import { parseJson, phonesFieldToE164 } from 'twenty-shared/utils';

const readString = (value: unknown): string =>
  typeof value === 'string' ? value.trim() : '';

const readList = (value: unknown): unknown[] => {
  const parsed = typeof value === 'string' ? parseJson<unknown>(value) : value;

  return Array.isArray(parsed) ? parsed : [];
};

export const readPersonContactDetails = (
  person?: { phones?: unknown; emails?: unknown } | null,
) => {
  const phones = isObject<Record<string, unknown>, unknown>(person?.phones)
    ? person.phones
    : undefined;
  const emails = isObject<Record<string, unknown>, unknown>(person?.emails)
    ? person.emails
    : undefined;
  const primaryPhone = readString(phones?.primaryPhoneNumber);
  const additionalPhone = primaryPhone
    ? undefined
    : readList(phones?.additionalPhones).find(
        (phone): phone is Record<string, unknown> =>
          isObject<Record<string, unknown>, unknown>(phone) &&
          isNonEmptyString(readString(phone.number)),
      );
  const phone = {
    primaryPhoneNumber: primaryPhone || readString(additionalPhone?.number),
    primaryPhoneCallingCode: readString(
      primaryPhone
        ? phones?.primaryPhoneCallingCode
        : additionalPhone?.callingCode,
    ),
    primaryPhoneCountryCode: readString(
      primaryPhone
        ? phones?.primaryPhoneCountryCode
        : additionalPhone?.countryCode,
    ),
  };

  return {
    phone: phonesFieldToE164(phone) ?? phone.primaryPhoneNumber,
    email:
      readString(emails?.primaryEmail) ||
      (readList(emails?.additionalEmails)
        .map(readString)
        .find(isNonEmptyString) ??
        ''),
  };
};
