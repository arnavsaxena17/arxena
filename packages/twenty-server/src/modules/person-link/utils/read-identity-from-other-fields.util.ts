import { isNonEmptyString } from '@sniptt/guards';

import { type PersonIdentity } from 'src/modules/person-link/types/person-identity.type';

const EMAIL_KEYS = [
  'email_address',
  'email',
  'emailAddress',
  'email_addresses',
];
const PHONE_KEYS = ['phone_number', 'phone', 'phoneNumber', 'phone_numbers'];
const LINKEDIN_KEYS = ['linkedin_url', 'linkedinUrl', 'profile_url'];
const COMPANY_KEYS = ['job_company_name', 'jobCompanyName'];

const toFirstText = (value: unknown): string => {
  if (Array.isArray(value)) {
    return value.map(toFirstText).find(isNonEmptyString) ?? '';
  }

  return typeof value === 'string' || typeof value === 'number'
    ? String(value).split(',')[0].trim()
    : '';
};

// Candidates and Client Contacts have no email or phone field of their own;
// imports and tools leave those in otherFields
export const readIdentityFromOtherFields = (
  otherFields: unknown,
): Pick<PersonIdentity, 'email' | 'phone' | 'linkedinUrl' | 'companyName'> => {
  if (typeof otherFields !== 'object' || otherFields === null) {
    return {};
  }

  const fields = otherFields as Record<string, unknown>;
  const readFirst = (keys: string[]) =>
    keys.map((key) => toFirstText(fields[key])).find(isNonEmptyString) ?? null;

  return {
    email: readFirst(EMAIL_KEYS),
    phone: readFirst(PHONE_KEYS),
    linkedinUrl:
      LINKEDIN_KEYS.map((key) => toFirstText(fields[key])).find((url) =>
        url.toLowerCase().includes('linkedin.com/'),
      ) ?? null,
    companyName: readFirst(COMPANY_KEYS),
  };
};
