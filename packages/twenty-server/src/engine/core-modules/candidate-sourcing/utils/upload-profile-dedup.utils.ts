import { PersonCandidateDraft } from 'twenty-shared';

import { DataProcessingUtils } from 'src/engine/core-modules/candidate-data-sources/utils/data-processing.utils';
import { readCrmPersonId } from 'src/engine/core-modules/candidate-sourcing/utils/crm-person-id.util';
import { normalizeLinkedInUrl } from 'src/engine/core-modules/candidate-sourcing/utils/linkedin-url.utils';
import { extractLinkedinProfileId } from 'src/engine/core-modules/outreach-command/utils/extract-linkedin-profile-id.util';

export type CandidateUploadLookup = {
  byPersonId: Map<string, unknown>;
  byUniqueStringKey: Map<string, unknown>;
  byEmail: Map<string, unknown>;
  byPhone: Map<string, unknown>;
  byLinkedinUrl: Map<string, unknown>;
  byHiringNaukriUrl: Map<string, unknown>;
  byResdexNaukriUrl: Map<string, unknown>;
};

const LINKEDIN_IDENTITY_MIN_LENGTH = 3;

export const normalizeUrlForDedup = (raw: string): string => {
  if (!raw || typeof raw !== 'string') {
    return '';
  }
  const trimmed = raw.trim();
  if (!trimmed) {
    return '';
  }
  try {
    const withScheme = trimmed.startsWith('http')
      ? trimmed
      : `https://${trimmed}`;
    const u = new URL(withScheme);
    return `${u.hostname.toLowerCase()}${u.pathname.replace(/\/$/, '')}${u.search}`.toLowerCase();
  } catch {
    return trimmed.toLowerCase().replace(/\/$/, '');
  }
};

type LooseProfile = PersonCandidateDraft | Record<string, unknown>;

export const extractLinkedinIdentityKey = (value: unknown): string => {
  return extractLinkedinProfileId(value).trim().toLowerCase();
};

export const collectLinkedinIdentityKeysFromProfile = (
  profile: LooseProfile,
): string[] => {
  const keys = new Set<string>();
  const add = (value: unknown) => {
    const key = extractLinkedinIdentityKey(value);
    if (key.length >= LINKEDIN_IDENTITY_MIN_LENGTH) {
      keys.add(key);
    }
  };

  add(profile);
  const p = profile as Record<string, unknown>;
  add(p.linkedinUrl);
  add(p.linkedinProfileId);
  add(p.public_identifier);
  add(p.linkedinLink);
  add(p.profileUrl);
  add(p.person);

  return [...keys];
};

export const linkedinUrlVariantsForIdentity = (identity: string): string[] => {
  const id = identity.trim();
  if (!id) {
    return [];
  }

  if (id.toLowerCase().includes('linkedin.com')) {
    const norm = normalizeLinkedInUrl(id);
    const withoutSlash = norm.replace(/\/$/, '');
    return [
      ...new Set([norm, withoutSlash, `${withoutSlash}/`].filter(Boolean)),
    ];
  }

  const slug = id.replace(/^@/, '');
  return [
    `https://linkedin.com/in/${slug}`,
    `https://www.linkedin.com/in/${slug}`,
    `https://linkedin.com/in/${slug}/`,
    `https://www.linkedin.com/in/${slug}/`,
  ];
};

export const collectLinkedinIdentityLookupKeys = (
  profile: LooseProfile,
): string[] => {
  const keys = new Set<string>();

  for (const identity of collectLinkedinIdentityKeysFromProfile(profile)) {
    keys.add(identity);
    for (const variant of linkedinUrlVariantsForIdentity(identity)) {
      keys.add(variant);
      keys.add(variant.toLowerCase());
      const normalized = normalizeLinkedInUrl(variant);
      if (normalized) {
        keys.add(normalized);
        keys.add(normalized.toLowerCase());
      }
    }
  }

  const p = profile as Record<string, unknown>;
  const rawUrls = [p.linkedinUrl, p.linkedinLink, p.profileUrl];
  for (const raw of rawUrls) {
    const url =
      typeof raw === 'string'
        ? raw
        : raw && typeof raw === 'object' && 'primaryLinkUrl' in raw
          ? String((raw as { primaryLinkUrl?: unknown }).primaryLinkUrl ?? '')
          : '';
    if (url.trim()) {
      keys.add(normalizeLinkedInUrl(url));
      keys.add(url.trim().toLowerCase());
    }
  }

  return [...keys].filter(Boolean);
};

export const indexLinkedinIdentitiesIntoMap = (
  map: Map<string, unknown>,
  node: unknown,
  linkedinValue?: unknown,
): void => {
  const sources: unknown[] =
    linkedinValue === undefined ? [node] : [node, linkedinValue];

  for (const source of sources) {
    for (const key of collectLinkedinIdentityLookupKeys(
      (source && typeof source === 'object'
        ? source
        : { linkedinProfileId: source }) as LooseProfile,
    )) {
      if (!map.has(key)) {
        map.set(key, node);
      }
    }
  }
};

export const findExistingPersonByLinkedinIdentity = <T extends { id?: string }>(
  profile: LooseProfile,
  byLinkedin: Map<string, T>,
): T | undefined => {
  for (const key of collectLinkedinIdentityLookupKeys(profile)) {
    const person = byLinkedin.get(key);
    if (person?.id) {
      return person;
    }
  }
  return undefined;
};

export const linkedinIlikePattern = (identity: string): string => {
  const safe = identity.replace(/[%_\\]/g, '').trim();
  if (safe.length < LINKEDIN_IDENTITY_MIN_LENGTH) {
    return '';
  }
  return `%${safe}%`;
};

/**
 * Resolves phone input for dedup / lookup: GraphQL-style `phones` / `phone`
 * ({ primaryPhoneNumber, ... }), optional nested `person`, then flat legacy fields.
 */
export const extractPhoneRawForUploadDedup = (
  profile: LooseProfile,
): unknown => {
  const p = profile as Record<string, unknown>;

  const fromPhonesShape = (o: unknown): unknown => {
    if (!o || typeof o !== 'object') {
      return undefined;
    }
    const obj = o as Record<string, unknown>;
    if (
      typeof obj.primaryPhoneNumber === 'string' &&
      obj.primaryPhoneNumber.trim() !== ''
    ) {
      return o;
    }
    return undefined;
  };

  const fromPerson = (person: unknown): unknown => {
    if (!person || typeof person !== 'object') {
      return undefined;
    }
    const per = person as Record<string, unknown>;
    return fromPhonesShape(per.phones) ?? fromPhonesShape(per.phone);
  };

  const fromSpreadsheetColumns =
    p['Phone number (phones)'] ??
    p['Phone number (phoneNumber)'] ??
    p['Phone Number'] ??
    p.phone_number;

  return (
    fromPhonesShape(p.phones) ??
    fromPhonesShape(p.phone) ??
    fromPerson(p.person) ??
    p.phoneNumbers ??
    p.phoneNumber ??
    (Array.isArray(p.phoneNumbers)
      ? (p.phoneNumbers as unknown[])[0]
      : undefined) ??
    fromSpreadsheetColumns
  );
};

/**
 * Resolves email input for dedup / lookup: GraphQL-style `emails` / `email`
 * ({ primaryEmail, ... }), optional nested `person`, then flat legacy fields.
 */
export const extractEmailRawForUploadDedup = (
  profile: LooseProfile,
): unknown => {
  const p = profile as Record<string, unknown>;

  const fromEmailsShape = (o: unknown): unknown => {
    if (!o || typeof o !== 'object') {
      return undefined;
    }
    const obj = o as Record<string, unknown>;
    if (
      typeof obj.primaryEmail === 'string' &&
      obj.primaryEmail.trim() !== ''
    ) {
      return o;
    }
    return undefined;
  };

  const fromPerson = (person: unknown): unknown => {
    if (!person || typeof person !== 'object') {
      return undefined;
    }
    const per = person as Record<string, unknown>;
    return fromEmailsShape(per.emails) ?? fromEmailsShape(per.email);
  };

  const fromSpreadsheetColumns =
    p['Email (emails)'] ??
    p['Email (email)'] ??
    p['Email ID'] ??
    p.email_address;

  return (
    fromEmailsShape(p.emails) ??
    fromEmailsShape(p.email) ??
    fromPerson(p.person) ??
    p.emailAddress ??
    p.emailAddresses ??
    p.email ??
    fromSpreadsheetColumns
  );
};

const linkUrl = (v: unknown): string => {
  if (v && typeof v === 'object' && 'primaryLinkUrl' in (v as object)) {
    const u = (v as { primaryLinkUrl?: string }).primaryLinkUrl;
    return typeof u === 'string' ? u : '';
  }
  return '';
};

/**
 * Extracts resdex / hiring / linkedin URL identifiers in priority order for dedup + DB lookup.
 * Priority for a single "url tier" dedup key: resdex → hiring → linkedin.
 */
export const extractUploadUrlBucket = (
  profile: LooseProfile,
): {
  resdexNorm: string;
  hiringNorm: string;
  linkedinNorm: string;
  linkedinIdentity: string;
  primaryUrlDedupKey: string;
} => {
  const p = profile as Record<string, unknown>;
  const profileUrl = typeof p.profileUrl === 'string' ? p.profileUrl : '';
  const linkedinField = typeof p.linkedinUrl === 'string' ? p.linkedinUrl : '';

  let resdexNorm = '';
  if (profileUrl.toLowerCase().includes('resdex')) {
    resdexNorm = normalizeUrlForDedup(profileUrl);
  }
  if (!resdexNorm) {
    const fromObj = linkUrl(p.resdexNaukriUrl);
    if (fromObj) {
      resdexNorm = normalizeUrlForDedup(fromObj);
    }
  }

  let hiringNorm = '';
  if (
    profileUrl &&
    profileUrl.toLowerCase().includes('hiring') &&
    profileUrl.toLowerCase().includes('naukri')
  ) {
    hiringNorm = normalizeUrlForDedup(profileUrl);
  }
  if (!hiringNorm) {
    const fromObj = linkUrl(p.hiringNaukriUrl);
    if (fromObj) {
      hiringNorm = normalizeUrlForDedup(fromObj);
    }
  }

  let linkedinNorm = '';
  if (profileUrl.toLowerCase().includes('linkedin')) {
    linkedinNorm = normalizeLinkedInUrl(profileUrl);
  }
  if (!linkedinNorm && linkedinField) {
    linkedinNorm = normalizeLinkedInUrl(linkedinField);
  }
  if (!linkedinNorm) {
    const fromObj = linkUrl(p.linkedinUrl);
    if (fromObj) {
      linkedinNorm = normalizeLinkedInUrl(fromObj);
    }
  }

  const linkedinIdentity =
    extractLinkedinIdentityKey(linkedinNorm) ||
    collectLinkedinIdentityKeysFromProfile(profile)[0];

  let primaryUrlDedupKey = '';
  if (resdexNorm) {
    primaryUrlDedupKey = `url:resdex:${resdexNorm}`;
  } else if (hiringNorm) {
    primaryUrlDedupKey = `url:hiring:${hiringNorm}`;
  } else if (linkedinIdentity) {
    primaryUrlDedupKey = `url:linkedin:${linkedinIdentity}`;
  } else if (linkedinNorm) {
    primaryUrlDedupKey = `url:linkedin:${linkedinNorm}`;
  }

  return {
    resdexNorm,
    hiringNorm,
    linkedinNorm,
    linkedinIdentity,
    primaryUrlDedupKey,
  };
};

export const getUploadProfileDedupMapKey = (
  profile: LooseProfile,
  dataProcessingUtils: DataProcessingUtils,
): string => {
  const p = profile as Record<string, unknown>;
  const { primaryUrlDedupKey } = extractUploadUrlBucket(profile);
  if (primaryUrlDedupKey) {
    return primaryUrlDedupKey;
  }

  const phoneRaw = extractPhoneRawForUploadDedup(profile);
  const phoneData = dataProcessingUtils.parsePhoneNumbers(phoneRaw);
  if (
    phoneData.primaryPhoneNumber &&
    phoneData.primaryPhoneNumber.trim() !== ''
  ) {
    return `phone:${dataProcessingUtils.cleanPhoneNumber(phoneData.primaryPhoneNumber)}`;
  }

  const emailRaw = extractEmailRawForUploadDedup(profile);
  const emailData = dataProcessingUtils.parseEmails(emailRaw);
  if (emailData.primaryEmail && emailData.primaryEmail.trim() !== '') {
    return `email:${emailData.primaryEmail.toLowerCase().trim()}`;
  }

  const usk =
    typeof p.uniqueStringKey === 'string' ? p.uniqueStringKey.trim() : '';
  if (usk) {
    return `usk:${usk}`;
  }

  const id = typeof p.id === 'string' ? p.id.trim() : '';
  if (id) {
    return `id:${id}`;
  }

  return 'anon:empty';
};

/**
 * Pre-transform spreadsheet rows often only have `Phone Number` / `Email ID` columns.
 * If we returned `anon:empty` for every row, dedup would collapse the whole upload to one record.
 */
export const getUploadProfileDedupMapKeyOrRowFallback = (
  profile: LooseProfile,
  dataProcessingUtils: DataProcessingUtils,
  rowIndex: number,
): string => {
  const k = getUploadProfileDedupMapKey(profile, dataProcessingUtils);
  if (k === 'anon:empty') {
    return `raw_row:${rowIndex}`;
  }
  return k;
};

export const deduplicateProfilesForUpload = <T extends LooseProfile>(
  profiles: T[],
  dataProcessingUtils: DataProcessingUtils,
): T[] => {
  const map = new Map<string, T>();
  for (let i = 0; i < profiles.length; i++) {
    const profile = profiles[i];
    const k = getUploadProfileDedupMapKeyOrRowFallback(
      profile,
      dataProcessingUtils,
      i,
    );
    map.set(k, profile);
  }
  return Array.from(map.values());
};

export const deduplicateLooseUploadRows = (
  rows: Record<string, unknown>[],
  dataProcessingUtils: DataProcessingUtils,
): Record<string, unknown>[] => {
  const map = new Map<string, Record<string, unknown>>();
  for (let i = 0; i < rows.length; i++) {
    const row = rows[i];
    const k = getUploadProfileDedupMapKeyOrRowFallback(
      row,
      dataProcessingUtils,
      i,
    );
    map.set(k, row);
  }
  return Array.from(map.values());
};

export const findExistingCandidateForUpload = (
  lookup: CandidateUploadLookup,
  profile: LooseProfile,
  dataProcessingUtils: DataProcessingUtils,
): unknown | undefined => {
  const p = profile as Record<string, unknown>;
  const crmPersonId = readCrmPersonId(profile);
  if (crmPersonId) {
    // The row names its Person, so nothing else on it may pick another one
    return lookup.byPersonId.get(crmPersonId);
  }
  const { resdexNorm, hiringNorm, linkedinNorm } =
    extractUploadUrlBucket(profile);
  if (resdexNorm) {
    const c = lookup.byResdexNaukriUrl.get(resdexNorm);
    if (c) {
      return c;
    }
  }
  if (hiringNorm) {
    const c = lookup.byHiringNaukriUrl.get(hiringNorm);
    if (c) {
      return c;
    }
  }
  for (const key of collectLinkedinIdentityLookupKeys(profile)) {
    const c = lookup.byLinkedinUrl.get(key);
    if (c) {
      return c;
    }
  }
  if (linkedinNorm) {
    const c = lookup.byLinkedinUrl.get(linkedinNorm);
    if (c) {
      return c;
    }
  }

  const phoneRaw = extractPhoneRawForUploadDedup(profile);
  const phoneData = dataProcessingUtils.parsePhoneNumbers(phoneRaw);
  if (
    phoneData.primaryPhoneNumber &&
    phoneData.primaryPhoneNumber.trim() !== ''
  ) {
    const cleaned = dataProcessingUtils.cleanPhoneNumber(
      phoneData.primaryPhoneNumber,
    );
    if (cleaned) {
      const byPh = lookup.byPhone.get(cleaned);
      if (byPh) {
        return byPh;
      }
    }
  }

  const emailRaw = extractEmailRawForUploadDedup(profile);
  const emailData = dataProcessingUtils.parseEmails(emailRaw);
  if (emailData.primaryEmail && emailData.primaryEmail.trim() !== '') {
    const em = emailData.primaryEmail.toLowerCase().trim();
    const byE = lookup.byEmail.get(em);
    if (byE) {
      return byE;
    }
  }

  const usk =
    typeof p.uniqueStringKey === 'string' ? p.uniqueStringKey.trim() : '';
  if (usk) {
    return lookup.byUniqueStringKey.get(usk);
  }

  return undefined;
};
