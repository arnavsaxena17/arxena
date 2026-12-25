import { isNonEmptyString } from '@sniptt/guards';

import { hasPhoneDigits } from 'src/engine/core-modules/candidate-data-sources/utils/scraped-placeholder.util';
import {
  canonicalizeLinkedinProfileUrl,
  extractLinkedinProfileId,
} from 'src/engine/core-modules/outreach-command/utils/extract-linkedin-profile-id.util';
import {
  type PhonesFieldGraphQLInput,
  transformPhonesValue,
} from 'src/engine/core-modules/record-transformer/utils/transform-phones-value.util';
import { type PersonIdentity } from 'src/modules/person-link/types/person-identity.type';

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const COMPARED_PHONE_DIGITS = 10;

export type NormalizedPersonIdentity = {
  personId: string;
  uniqueStringKey: string;
  firstName: string;
  lastName: string;
  nameKey: string;
  email: string;
  phones: NonNullable<PhonesFieldGraphQLInput> | null;
  phoneKey: string;
  linkedinKey: string;
  linkedinUrl: string;
  companyId: string;
  companyName: string;
  companyNameKey: string;
};

const collapseSpaces = (value: string | null | undefined): string =>
  (value ?? '').trim().replace(/\s+/g, ' ');

export const toTextKey = (value: string | null | undefined): string =>
  collapseSpaces(value).toLowerCase();

export const toPhoneKey = (value: string | null | undefined): string =>
  hasPhoneDigits(value)
    ? (value ?? '').replace(/\D/g, '').slice(-COMPARED_PHONE_DIGITS)
    : '';

export const toEmailKey = (value: string | null | undefined): string => {
  const email = toTextKey(value);

  return EMAIL_PATTERN.test(email) ? email : '';
};

export const toLinkedinKey = (value: string | null | undefined): string =>
  isNonEmptyString(value) && value.toLowerCase().includes('linkedin.com/')
    ? extractLinkedinProfileId(value).toLowerCase()
    : '';

// Numbers without a country code are read as Indian, as uploads do
const toStorablePhones = (
  value: string | null | undefined,
): NonNullable<PhonesFieldGraphQLInput> | null => {
  if (!hasPhoneDigits(value)) {
    return null;
  }

  const trimmed = (value ?? '').trim();
  const isInternational = trimmed.startsWith('+');

  try {
    return (
      transformPhonesValue({
        input: {
          primaryPhoneNumber: trimmed,
          ...(isInternational
            ? {}
            : {
                primaryPhoneCountryCode: 'IN',
                primaryPhoneCallingCode: '+91',
              }),
        },
      }) ?? null
    );
  } catch {
    // A bad phone never blocks the Person: it is created without one
    return null;
  }
};

export const normalizePersonIdentity = (
  identity: PersonIdentity,
): NormalizedPersonIdentity => {
  const name = collapseSpaces(identity.name);
  const [firstName = '', ...otherNames] = name.split(' ');
  const phones = toStorablePhones(identity.phone);
  const linkedinKey = toLinkedinKey(identity.linkedinUrl);

  return {
    personId: identity.personId ?? '',
    uniqueStringKey: (identity.uniqueStringKey ?? '').trim(),
    firstName,
    lastName: otherNames.join(' '),
    nameKey: toTextKey(name),
    email: toEmailKey(identity.email),
    phones,
    phoneKey: toPhoneKey(phones?.primaryPhoneNumber),
    linkedinKey,
    // Some profile ids (ACoAA...) are case sensitive, so the stored URL cannot
    // be rebuilt from the lowercased key
    linkedinUrl:
      linkedinKey === ''
        ? ''
        : canonicalizeLinkedinProfileUrl(identity.linkedinUrl),
    companyId: identity.companyId ?? '',
    companyName: collapseSpaces(identity.companyName),
    companyNameKey: toTextKey(identity.companyName),
  };
};

export const canIdentifyPerson = (
  identity: NormalizedPersonIdentity,
): boolean =>
  [
    identity.nameKey,
    identity.email,
    identity.phoneKey,
    identity.linkedinKey,
  ].some((key) => key !== '');
