import { Injectable } from '@nestjs/common';

import { type PersonCandidateDraft } from 'twenty-shared';
import { isCanonicalCandidateSource } from 'twenty-shared/arx';

import { DataProcessingUtils } from 'src/engine/core-modules/candidate-data-sources/utils/data-processing.utils';
import {
  BaseDataSourceTransformerService,
  type TransformationContext,
} from 'src/engine/core-modules/candidate-data-sources/services/data-sources/base-data-source-transformer.service';
import { NAUKRI_JUDGED_FIELDS } from 'src/engine/core-modules/tool/tools/save-naukri-profile-tool/naukri-draft-to-outreach-row.util';

export const PEOPLE_TAB_DATA_SOURCE = 'people_tab';

// A People-tab row flattened for the importer: the tab columns plus its
// otherFields at the top level, where save tools put the original draft fields.
export type PeopleTabImportRow = Record<string, unknown> & {
  name?: string;
  title?: string;
  headline?: string;
  companyName?: string;
  linkedinUrl?: string;
  email?: string;
  dataSource?: string;
};

// Set from the row above (name, location, title) or mapped to draft shape
// below (work history, education)
const MAPPED_SEPARATELY = new Set([
  'experience',
  'education',
  'locationName',
  'profileTitle',
]);

// Every field the judge reads off a Naukri row, so the Candidate keeps last
// active, profile updated and the other listing facts the tab shows
const COPIED_DRAFT_FIELDS = [
  ...new Set([
    'resumeDownloadUrl',
    'skills',
    'industry',
    ...NAUKRI_JUDGED_FIELDS.map(([key]) => key).filter(
      (key) => !MAPPED_SEPARATELY.has(key),
    ),
  ]),
];

const LINKEDIN_PROFILE_URL = /linkedin\.com\/(?:mwlite\/)?in\//i;

const text = (value: unknown): string =>
  typeof value === 'string' ? value.trim() : '';

const objectEntries = (value: unknown): Record<string, unknown>[] =>
  Array.isArray(value)
    ? value.filter(
        (entry): entry is Record<string, unknown> =>
          typeof entry === 'object' && entry !== null && !Array.isArray(entry),
      )
    : [];

// The source the row came from, so the Candidate keeps it (and the messaging
// channel that follows from it) instead of becoming a generic upload.
export const resolvePeopleTabRowSource = (row: PeopleTabImportRow): string => {
  const stamped = text(row.dataSource);

  if (stamped !== '' && isCanonicalCandidateSource(stamped)) {
    return stamped;
  }

  return LINKEDIN_PROFILE_URL.test(text(row.linkedinUrl))
    ? 'linkedin_search'
    : 'data_upload';
};

// Rows on the People tab were already imported once by their own source's
// transformer, so this only maps the tab shape back onto a draft. Running the
// source transformer again on a tab row breaks (it expects the raw payload).
@Injectable()
export class PeopleTabTransformerService extends BaseDataSourceTransformerService {
  constructor(dataProcessingUtils: DataProcessingUtils) {
    super(dataProcessingUtils);
  }

  getDataSourceIdentifier(): string {
    return PEOPLE_TAB_DATA_SOURCE;
  }

  transformToUserProfile(
    candidateData: PeopleTabImportRow,
    context: TransformationContext,
  ): PersonCandidateDraft {
    const row = candidateData;
    const sourceContext = {
      ...context,
      dataSource: resolvePeopleTabRowSource(row),
    };
    // A tab row id is the tab's own key, not a CRM id
    const profile = this.createBaseUserProfile(
      { ...row, id: undefined },
      sourceContext,
    );

    this.processNameData(row, profile);
    this.processContactData(row, profile);

    const title = text(row.title);
    const companyName = text(row.companyName);
    const linkedinUrl = text(row.linkedinUrl);
    const headline = text(row.resumeHeadline) || text(row.headline);
    const location = text(row.locationName) || text(row.location);

    // Left unset (the base draft's null) when the tab has no value
    if (title !== '') profile.jobTitle = title;
    if (companyName !== '') profile.jobCompanyName = companyName;
    if (headline !== '' || title !== '')
      profile.profileTitle = headline || title;
    if (linkedinUrl !== '') profile.linkedinUrl = linkedinUrl;
    profile.profileUrl = text(row.profileUrl) || linkedinUrl;

    if (location !== '') {
      this.processLocationData({ location }, profile);
    }

    this.copyDraftFields(row, profile);

    return profile;
  }

  private copyDraftFields(
    row: PeopleTabImportRow,
    profile: PersonCandidateDraft,
  ): void {
    const draft = profile as unknown as Record<string, unknown>;

    // Only draft-shaped entries (objects); a LinkedIn row stores its
    // experience as text, which has no place in the draft
    const experience = objectEntries(row.experience);
    const education = objectEntries(row.education);

    if (experience.length > 0) {
      profile.experience =
        experience as unknown as PersonCandidateDraft['experience'];
      // Stats first: the years the source itself reported win below
      this.calculateExperienceStats(profile);
    }

    if (education.length > 0) {
      profile.education =
        education as unknown as PersonCandidateDraft['education'];
    }

    for (const key of COPIED_DRAFT_FIELDS) {
      const value = row[key];

      if (value !== undefined && value !== null && value !== '') {
        draft[key] = value;
      }
    }

    const hiringNaukriUrl = text(row.hiringNaukriUrl);

    if (hiringNaukriUrl !== '') {
      draft.hiringNaukriUrl = {
        primaryLinkUrl: hiringNaukriUrl,
        primaryLinkLabel: '',
      };
    }
  }
}
