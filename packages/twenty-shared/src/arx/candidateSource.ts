// Canonical candidate source keys stored on Candidate.source. These mirror
// DataSourceType in candidate-data-sources plus legacy aliases that older rows
// still carry. One list drives the type, the display labels and the WhatsApp
// template source parameter.
export const CANDIDATE_SOURCE_CANONICAL_VALUES = [
  'hiring_naukri',
  'rms_naukri',
  'resdex_naukri',
  'apna_database',
  'linkedin_premium',
  'linkedin_premium_jobs',
  'linkedin_recruiter_jobs',
  'linkedin_recruiter_lite',
  'profile_data_naukri',
  'spreadsheet_import',
  'data_upload',
  'linkedin_sales_navigator',
  'linkedin_search',
  'linkedin_xray',
  'parsed_cv',
  // Recommended by another candidate, named in otherFields.referred_by
  'referral',
] as const;

// Legacy / alternate spellings still present on existing candidates
export const CANDIDATE_SOURCE_LEGACY_VALUES = [
  'hiring_resdex',
  'apna',
  'linkedin',
  'LinkedIn',
  'Apna',
  'crm_person',
] as const;

export const CANDIDATE_SOURCE_VALUES = [
  ...CANDIDATE_SOURCE_CANONICAL_VALUES,
  ...CANDIDATE_SOURCE_LEGACY_VALUES,
] as const;

export type CanonicalCandidateSource =
  (typeof CANDIDATE_SOURCE_CANONICAL_VALUES)[number];
export type CandidateSource = (typeof CANDIDATE_SOURCE_VALUES)[number];

export const CANDIDATE_SOURCE_LABELS: Record<CandidateSource, string> = {
  hiring_naukri: 'Naukri',
  rms_naukri: 'Naukri',
  resdex_naukri: 'Naukri',
  apna_database: 'Apna',
  linkedin_premium: 'LinkedIn',
  linkedin_premium_jobs: 'LinkedIn',
  linkedin_recruiter_jobs: 'LinkedIn',
  linkedin_recruiter_lite: 'LinkedIn',
  profile_data_naukri: 'Naukri',
  spreadsheet_import: 'Spreadsheet',
  data_upload: 'Upload',
  linkedin_sales_navigator: 'LinkedIn',
  linkedin_search: 'LinkedIn',
  linkedin_xray: 'LinkedIn',
  parsed_cv: 'CV',
  referral: 'Referral',
  hiring_resdex: 'Naukri',
  apna: 'Apna',
  linkedin: 'LinkedIn',
  LinkedIn: 'LinkedIn',
  Apna: 'Apna',
  crm_person: 'CRM',
};

export const isCandidateSource = (value: string): value is CandidateSource =>
  (CANDIDATE_SOURCE_VALUES as readonly string[]).includes(value);

export const isCanonicalCandidateSource = (
  value: string,
): value is CanonicalCandidateSource =>
  (CANDIDATE_SOURCE_CANONICAL_VALUES as readonly string[]).includes(value);

export const toCandidateSource = (
  value: string | null | undefined,
): CandidateSource | '' => {
  const trimmed = (value ?? '').trim();

  if (!trimmed) {
    return '';
  }

  if (isCandidateSource(trimmed)) {
    return trimmed;
  }

  const normalized = trimmed.toLowerCase();
  const match = CANDIDATE_SOURCE_VALUES.find(
    (source) => source.toLowerCase() === normalized,
  );

  return match ?? '';
};

export const resolveCandidateSourceLabel = (
  value: string | null | undefined,
): string => {
  const trimmed = (value ?? '').trim();

  if (!trimmed) {
    return '';
  }

  const source = toCandidateSource(trimmed);

  return source ? CANDIDATE_SOURCE_LABELS[source] : '';
};
