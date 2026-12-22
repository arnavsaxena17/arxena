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
    ['expectedSalary', expectedSalaryOf(draft)],
    ['noticePeriod', draft.noticePeriod],
    // Hiring Excel rows carry it as a raw column, not on the draft
    ['lastActive', draft.lastActivity ?? additionalOf(draft, 'lastActive')],
    ['preferredLocations', draft.preferredLocations],
    ['industry', draft.industry],
    ['locationName', draft.locationName],
    ['homeTown', draft.homeTown],
    ['profileTitle', draft.profileTitle],
    ['certifications', draft.certifications],
    ['languages', draft.languages],
    ...NAUKRI_EXTRA_KEYS.map((key): [string, unknown] => [
      key,
      (draft as PersonCandidateDraft & Record<string, unknown>)[key],
    ]),
    // Gender, birth date and marital status are kept off the row on purpose:
    // the judge must never rank people on them
    // A job's screening questions differ per job: one tab column per question
    ...screeningAnswers(draft),
  ];

  return Object.fromEntries(
    entries.filter(
      ([, value]) =>
        value !== null &&
        value !== undefined &&
        value !== '' &&
        // Exports write NA for an empty cell
        !(typeof value === 'string' && /^(na|n\/a|-)$/i.test(value.trim())) &&
        !(Array.isArray(value) && value.length === 0),
    ),
  );
};

// Set on the draft by the Resdex and Hiring transformers (readResdexExtras,
// readHiringExtras)
const NAUKRI_EXTRA_KEYS = [
  'about',
  'profileSummary',
  'insightTags',
  'functionalArea',
  'role',
  'highestDegree',
  'otherSkills',
  'activeStatus',
  'appliedDate',
  'candidateType',
  'subIndustry',
  'pipelineStage',
  'recruiterComments',
  'appliesFolder',
  'currentlyUnemployed',
  'naukriMatch',
  'certificationsText',
  'interestedSkills',
  'verifiedSkills',
  'profileTags',
  'instituteTags',
  'profileUpdated',
  'immediatelyAvailable',
  'fresher',
];

const additionalOf = (draft: PersonCandidateDraft, key: string): unknown =>
  draft.additionalData?.[key];

// Hiring Excel answer columns arrive as `Ans(<question>)`
const screeningAnswers = (
  draft: PersonCandidateDraft,
): Array<[string, unknown]> =>
  Object.entries(draft.qaFields ?? {}).map(([column, answer]) => [
    `${SCREENING_ANSWER_PREFIX}${column.replace(/^Ans\((.*)\)$/s, '$1').trim()}`,
    answer,
  ]);

// Resdex only: the shared draft type has no field for it
const expectedSalaryOf = (draft: PersonCandidateDraft): number | undefined =>
  (draft as PersonCandidateDraft & { expectedSalary?: number }).expectedSalary;

const describeJobDates = (
  startDate: string | null | undefined,
  endDate: string | null | undefined,
): string =>
  startDate
    ? ` (${startDate.slice(0, 7)} to ${endDate ? endDate.slice(0, 7) : 'now'})`
    : '';

export const describePay = (salary: unknown, kind = 'current'): string => {
  const rupees = Number(salary ?? 0);

  return rupees > 0
    ? `${kind} pay ${Math.round(rupees / 10_000) / 10} lakh rupees a year`
    : '';
};

// The evidence a Naukri draft carries, for the judge: a Resdex listing row
// (snapshot) or an Excel / full profile row (profile)
export const naukriDraftEvidence = (draft: PersonCandidateDraft): string =>
  [
    // First, because long skill lists push the end past the cut
    draft.inferredYearsExperience !== null &&
    draft.inferredYearsExperience !== undefined
      ? `${draft.inferredYearsExperience} yrs`
      : '',
    describePay(draft.inferredSalary),
    describePay(expectedSalaryOf(draft), 'expected'),
    draft.noticePeriod ? `notice period ${draft.noticePeriod}` : '',
    draft.lastActivity ? `last active ${draft.lastActivity}` : '',
    draft.resumeHeadline,
    draft.profileTitle,
    draft.keySkills,
    draft.skills,
    draft.industry,
    draft.locationName,
    ...(draft.experience ?? []).slice(0, 5).map((entry) =>
      [entry.title?.name, entry.company?.name]
        .filter((part) => typeof part === 'string' && part !== '')
        .join(' @ ')
        .concat(describeJobDates(entry.startDate, entry.endDate)),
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

// Someone between jobs has no current job on Naukri: their last one names them
const jobOf = (
  draft: PersonCandidateDraft,
): { title: string; companyName: string } => {
  const lastJob = draft.experience?.[0];
  const hasCurrentJob = Boolean(draft.jobTitle || draft.jobCompanyName);

  return hasCurrentJob
    ? {
        title: draft.jobTitle ?? '',
        companyName: draft.jobCompanyName ?? '',
      }
    : {
        title: lastJob?.title?.name ?? '',
        companyName: lastJob?.company?.name ?? '',
      };
};

// The key the tab row is written under, so a verdict and a later full
// profile land on the same row
export const naukriDraftKey = (draft: PersonCandidateDraft): string =>
  personIdentityKey({
    name: draft.fullName,
    companyName: jobOf(draft).companyName,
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
  ...jobOf(draft),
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

// Keys that identify or reach the person: never evidence of fit
export const NAUKRI_NOT_JUDGED_FIELDS = [
  'dataSource',
  'uniqueStringKey',
  'phoneNumber',
  'profileUrl',
  'hiringNaukriUrl',
  'resumeDownloadUrl',
];

// Every other key compactNaukriOtherFields writes, in the order the judge
// reads them: short facts first, long skill lists last. A key missing here is
// never shown to the judge, so the spec checks the two lists cover every key.
export const NAUKRI_JUDGED_FIELDS: Array<[key: string, label: string]> = [
  ['resumeHeadline', 'Resume headline'],
  ['profileTitle', 'Profile title'],
  ['about', 'About (written by the candidate)'],
  ['profileSummary', 'Naukri profile summary'],
  ['functionalArea', 'Functional area'],
  ['role', 'Role'],
  ['currentlyUnemployed', 'Currently unemployed'],
  ['inferredYearsExperience', 'Total experience (years)'],
  ['fresher', 'Fresher'],
  ['inferredSalary', 'Current pay'],
  ['expectedSalary', 'Expected pay'],
  ['noticePeriod', 'Notice period'],
  ['immediatelyAvailable', 'Immediately available'],
  ['lastActive', 'Last active on Naukri'],
  ['activeStatus', 'Naukri activity'],
  ['profileUpdated', 'Profile last updated'],
  ['appliedDate', 'Applied on'],
  ['candidateType', 'Candidate type'],
  ['appliesFolder', 'Applies folder'],
  ['pipelineStage', 'Pipeline stage'],
  ['recruiterComments', 'Recruiter comments'],
  ['locationName', 'Current location'],
  ['preferredLocations', 'Preferred locations'],
  ['homeTown', 'Home town'],
  ['industry', 'Industry'],
  ['subIndustry', 'Sub-industry'],
  // Education before work history: job descriptions run long
  ['education', 'Education'],
  ['highestDegree', 'Highest degree'],
  ['experience', 'Work history'],
  ['instituteTags', 'Institute tags'],
  ['certifications', 'Certifications'],
  ['certificationsText', 'Certifications'],
  ['languages', 'Languages'],
  ['profileTags', 'Naukri profile tags'],
  ['insightTags', 'Naukri insight tags'],
  ['naukriMatch', "Naukri's own match against the job"],
  ['verifiedSkills', 'Assessed and verified skills'],
  ['keySkills', 'Key skills'],
  ['skills', 'Skills'],
  ['interestedSkills', 'Skills of interest'],
  ['otherSkills', 'May also know'],
];

export const SCREENING_ANSWER_PREFIX = 'Q: ';

// Room for a long work history and every screening answer: real Hiring inbox
// profiles run to ~8000 chars with job descriptions. The old 1500-char
// listing text cut education and answers off behind long skill lists
export const NAUKRI_JUDGE_EVIDENCE_MAX_CHARS = 10000;

const DESCRIPTION_MAX_CHARS = 300;

const textOf = (value: unknown): string =>
  typeof value === 'string' ? value.trim() : '';

const yearOf = (value: unknown): string => textOf(value).slice(0, 4);

const describeJob = (job: Record<string, unknown>): string => {
  const title = textOf((job.title as { name?: unknown } | undefined)?.name);
  const company = textOf((job.company as { name?: unknown } | undefined)?.name);
  const description = textOf(job.description);

  return [
    [title, company].filter((part) => part !== '').join(' @ ') +
      describeJobDates(
        textOf(job.startDate) || null,
        textOf(job.endDate) || null,
      ),
    textOf(job.location),
    description.slice(0, DESCRIPTION_MAX_CHARS),
  ]
    .filter((part) => part !== '')
    .join(', ');
};

const describeEducation = (entry: Record<string, unknown>): string => {
  const institute = textOf(
    (entry.institute as { name?: unknown } | undefined)?.name,
  );
  const majors = Array.isArray(entry.majors)
    ? entry.majors.map(textOf).filter((major) => major !== '')
    : [];
  const degree = [textOf(entry.degrees), majors.join(', ')]
    .filter((part) => part !== '')
    .join(' in ');
  const years = [yearOf(entry.start_date), yearOf(entry.end_date)]
    .filter((year) => year !== '')
    .join(' to ');

  const marks = textOf(String(entry.gpa ?? ''));

  return [
    [degree, institute].filter((part) => part !== '').join(' @ '),
    years === '' ? '' : `(${years})`,
    marks === '' ? '' : `marks ${marks}`,
  ]
    .filter((part) => part !== '')
    .join(' ');
};

const describeValue = (key: string, value: unknown): string => {
  if (key === 'inferredSalary' || key === 'expectedSalary') {
    return describePay(
      value,
      key === 'expectedSalary' ? 'expected' : 'current',
    );
  }

  if (typeof value === 'boolean') {
    return value ? 'yes' : 'no';
  }

  if (Array.isArray(value)) {
    return value
      .map((item) => {
        if (typeof item !== 'object' || item === null) {
          return String(item).trim();
        }

        const record = item as Record<string, unknown>;

        return key === 'experience'
          ? describeJob(record)
          : key === 'education'
            ? describeEducation(record)
            : [textOf(record.name), textOf(record.organization)]
                .filter((part) => part !== '')
                .join(' @ ') || JSON.stringify(item);
      })
      .filter((item) => item !== '')
      .join(key === 'experience' || key === 'education' ? '; ' : ', ');
  }

  if (typeof value === 'object' && value !== null) {
    return JSON.stringify(value);
  }

  return String(value ?? '').trim();
};

export const isNaukriRowFields = (
  otherFields: Record<string, unknown> | undefined,
): boolean => textOf(otherFields?.dataSource).includes('naukri');

// Every Naukri field on a tab row, labelled, for the judge. Reads only the
// keys compactNaukriOtherFields writes, so verdicts stamped on the row by an
// earlier judgement never leak into the next one.
export const describeNaukriFieldsForJudge = (
  otherFields: Record<string, unknown> | undefined,
): string => {
  const fields = otherFields ?? {};
  const lines = NAUKRI_JUDGED_FIELDS.map(([key, label]) => {
    const value = describeValue(key, fields[key]);

    return value === '' ? '' : `${label}: ${value}`;
  });
  const answers = Object.entries(fields)
    .filter(([key]) => key.startsWith(SCREENING_ANSWER_PREFIX))
    .map(([question, answer]) => {
      const value = describeValue(question, answer);

      return value === '' ? '' : `Screening ${question} A: ${value}`;
    });
  // Screening answers go before the skill lists, which run longest
  const skillsAt = NAUKRI_JUDGED_FIELDS.findIndex(
    ([key]) => key === 'verifiedSkills',
  );

  return [...lines.slice(0, skillsAt), ...answers, ...lines.slice(skillsAt)]
    .filter((line) => line !== '')
    .join('\n')
    .slice(0, NAUKRI_JUDGE_EVIDENCE_MAX_CHARS);
};
