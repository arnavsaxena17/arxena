import { isNonEmptyString } from '@sniptt/guards';
import { resolveCandidateSourceLabel } from 'twenty-shared/arx';

import { type OutreachPersonRow } from '@/outreach-home/types/outreach-home.types';

// Finer than CANDIDATE_SOURCE_LABELS, which folds every Naukri portal into
// "Naukri": the People tab needs to tell a Resdex row from a Hiring one.
const SOURCE_LABELS: Record<string, string> = {
  resdex_naukri: 'Naukri Resdex',
  hiring_naukri: 'Naukri Hiring',
  hiring_resdex: 'Naukri Resdex',
  rms_naukri: 'Naukri RMS',
  profile_data_naukri: 'Naukri profile',
  apna_database: 'Apna',
  linkedin_search: 'LinkedIn search',
  linkedin_xray: 'LinkedIn X-ray',
  linkedin_premium: 'LinkedIn Premium',
  linkedin_premium_jobs: 'LinkedIn Premium Jobs',
  linkedin_recruiter_jobs: 'LinkedIn Recruiter',
  linkedin_recruiter_lite: 'LinkedIn Recruiter',
  linkedin_sales_navigator: 'Sales Navigator',
  spreadsheet_import: 'Spreadsheet',
  data_upload: 'Upload',
  parsed_cv: 'CV',
  crm_person: 'CRM',
};

// The search provider a sourcing run used, shown next to the source
const PROVIDER_LABELS: Record<string, string> = {
  linkedin: 'LinkedIn',
  harvest: 'Harvest',
  bright_data: 'Bright Data',
  serp: 'Google',
  web_llm: 'Web',
  apollo: 'Apollo',
  exa: 'Exa',
};

const LINKEDIN_PROFILE_URL = /linkedin\.com\/(?:mwlite\/)?in\//i;

const readOtherField = (otherFields: unknown, key: string): string => {
  if (typeof otherFields !== 'object' || otherFields === null) {
    return '';
  }

  const record = otherFields as Record<string, unknown>;
  const snakeKey = key.replace(
    /[A-Z]/g,
    (letter) => `_${letter.toLowerCase()}`,
  );
  const value = record[key] ?? record[snakeKey];

  return typeof value === 'string' ? value.trim() : '';
};

const labelSource = (source: string): string =>
  SOURCE_LABELS[source] ?? (resolveCandidateSourceLabel(source) || source);

// Candidate.source for CRM rows; the tab row's own dataSource otherwise, then
// the search provider when the row carries no source of its own.
export const resolveOutreachPersonSourceLabel = (
  person: OutreachPersonRow,
): string => {
  const source =
    person.source?.trim() || readOtherField(person.otherFields, 'dataSource');
  const provider = readOtherField(person.otherFields, 'sourcingProvider');
  const providerLabel = PROVIDER_LABELS[provider] ?? provider;

  if (!isNonEmptyString(source)) {
    // Rows written before sources were stamped: the CRM save treats a
    // LinkedIn profile URL as a LinkedIn row, so the column says the same
    return (
      providerLabel ||
      (LINKEDIN_PROFILE_URL.test(person.linkedinUrl ?? '') ? 'LinkedIn' : '')
    );
  }

  const sourceLabel = labelSource(source);

  return isNonEmptyString(providerLabel) &&
    !sourceLabel.toLowerCase().includes(providerLabel.toLowerCase())
    ? `${sourceLabel} · ${providerLabel}`
    : sourceLabel;
};
