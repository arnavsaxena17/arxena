import { type OutreachEphemeralCompany } from 'src/engine/core-modules/outreach-command/services/outreach-companies-cache.service';
import { type OutreachEphemeralPerson } from 'src/engine/core-modules/outreach-command/services/outreach-people-cache.service';
import { type OutreachRow } from 'src/engine/core-modules/outreach-command/rows/outreach-rows.types';

const companyOtherFields = (row: OutreachRow): Record<string, unknown> => ({
  ...(row.otherFields ?? {}),
  ...(row.linkedinUrl ? { linkedinUrl: row.linkedinUrl } : {}),
});

export const outreachRowToEphemeralCompany = (
  row: OutreachRow,
): OutreachEphemeralCompany => {
  const otherFields = companyOtherFields(row);

  return {
    id: row.key,
    name: row.name,
    domain: row.domain,
    industry: row.industry,
    employees: row.size,
    segment: '',
    icpFit: '',
    status: 'new',
    ...(Object.keys(otherFields).length > 0 ? { otherFields } : {}),
  };
};

// Candidate.source a search row becomes when saved to the CRM. Providers that
// return LinkedIn profiles map to the LinkedIn sources; the rest are left for
// the importer to infer from the row.
const PROVIDER_CANDIDATE_SOURCE: Partial<Record<OutreachRow['source'], string>> =
  {
    linkedin: 'linkedin_search',
    harvest: 'linkedin_search',
    bright_data: 'linkedin_search',
    serp: 'linkedin_xray',
  };

const personOtherFields = (row: OutreachRow): Record<string, unknown> => {
  const dataSource = row.linkedinUrl
    ? PROVIDER_CANDIDATE_SOURCE[row.source]
    : undefined;

  return {
    ...(row.source ? { sourcingProvider: row.source } : {}),
    ...(dataSource ? { dataSource } : {}),
    ...(row.location ? { locationName: row.location } : {}),
    // A tool's own keys win, including a dataSource it already knows
    ...(row.otherFields ?? {}),
  };
};

export const outreachRowToEphemeralPerson = (
  row: OutreachRow,
): OutreachEphemeralPerson => ({
  id: row.key,
  name: row.name,
  title: row.title,
  headline: row.title,
  summary: row.about,
  companyId: '',
  companyName: row.companyName,
  linkedinUrl: row.linkedinUrl,
  warmPath: '—',
  stage: 'queued',
  email: row.email,
  // Keeps the moment the search found the person, not the moment it was written
  createdAt: row.addedAt,
  otherFields: personOtherFields(row),
});
