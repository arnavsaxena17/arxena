import { type PersonCandidateDraft } from 'twenty-shared';

import { type OutreachRow } from 'src/engine/core-modules/outreach-command/rows/outreach-rows.types';
import { personIdentityKey } from 'src/engine/core-modules/outreach-command/utils/person-identity.util';

// The Naukri fields the tab keeps, in the keys save_people_to_crm reads
export const compactNaukriOtherFields = (
  draft: PersonCandidateDraft,
): Record<string, unknown> => {
  const entries: Array<[string, unknown]> = [
    ['dataSource', draft.dataSource],
    ['uniqueStringKey', draft.uniqueStringKey],
    ['phoneNumber', draft.phoneNumber],
    ['profileUrl', draft.profileUrl],
    ['hiringNaukriUrl', draft.hiringNaukriUrl?.primaryLinkUrl],
    ['resumeDownloadUrl', draft.resumeDownloadUrl],
    ['resumeHeadline', draft.resumeHeadline],
    ['keySkills', draft.keySkills],
    ['skills', draft.skills],
    ['experience', draft.experience],
    ['education', draft.education],
    ['inferredYearsExperience', draft.inferredYearsExperience],
    ['inferredSalary', draft.inferredSalary],
    ['noticePeriod', draft.noticePeriod],
    ['preferredLocations', draft.preferredLocations],
    ['industry', draft.industry],
    ['locationName', draft.locationName],
    // A job's screening questions differ per job: one tab column per question
    ...screeningAnswers(draft),
  ];

  return Object.fromEntries(
    entries.filter(
      ([, value]) =>
        value !== null &&
        value !== undefined &&
        value !== '' &&
        !(Array.isArray(value) && value.length === 0),
    ),
  );
};

// Hiring Excel answer columns arrive as `Ans(<question>)`
const screeningAnswers = (
  draft: PersonCandidateDraft,
): Array<[string, unknown]> =>
  Object.entries(draft.qaFields ?? {}).map(([column, answer]) => [
    `Q: ${column.replace(/^Ans\((.*)\)$/s, '$1').trim()}`,
    answer,
  ]);

// The evidence a Naukri draft carries, for the judge: a Resdex listing row
// (snapshot) or an Excel / full profile row (profile)
export const naukriDraftEvidence = (draft: PersonCandidateDraft): string =>
  [
    draft.resumeHeadline,
    draft.profileTitle,
    draft.keySkills,
    draft.skills,
    draft.industry,
    draft.locationName,
    draft.inferredYearsExperience !== null &&
    draft.inferredYearsExperience !== undefined
      ? `${draft.inferredYearsExperience} yrs`
      : '',
    ...(draft.experience ?? [])
      .slice(0, 4)
      .map((entry) =>
        [entry.title?.name, entry.company?.name]
          .filter((part) => typeof part === 'string' && part !== '')
          .join(' @ '),
      ),
    ...(draft.education ?? [])
      .slice(0, 2)
      .map((entry) =>
        [entry.degrees, entry.institute?.name]
          .filter((part) => typeof part === 'string' && part !== '')
          .join(' @ '),
      ),
    ...screeningAnswers(draft).map(
      ([question, answer]) => `${question} ${String(answer)}`,
    ),
  ]
    .filter((part) => typeof part === 'string' && part.trim() !== '')
    .join('; ')
    .slice(0, 1500);

// The key the tab row is written under, so a verdict and a later full
// profile land on the same row
export const naukriDraftKey = (draft: PersonCandidateDraft): string =>
  personIdentityKey({
    name: draft.fullName,
    companyName: draft.jobCompanyName ?? '',
    linkedinUrl: draft.linkedinUrl ?? '',
    email: draft.emailAddress ?? '',
  });

export const naukriDraftToOutreachRow = (
  draft: PersonCandidateDraft,
): OutreachRow => ({
  key: naukriDraftKey(draft),
  id: draft.uniqueStringKey ?? naukriDraftKey(draft),
  name: draft.fullName.trim(),
  domain: '',
  website: '',
  linkedinUrl: draft.linkedinUrl ?? '',
  title: draft.jobTitle ?? '',
  companyName: draft.jobCompanyName ?? '',
  email: draft.emailAddress ?? '',
  industry: draft.industry ?? '',
  location: draft.locationName ?? '',
  country: '',
  size: '',
  about: naukriDraftEvidence(draft),
  source: 'naukri',
  addedAt: new Date().toISOString(),
  otherFields: compactNaukriOtherFields(draft),
});
