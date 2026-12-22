import { ResdexNaukriTransformerService } from 'src/engine/core-modules/candidate-data-sources/services/data-sources/resdex-naukri-transformer.service';
import { type TransformationContext } from 'src/engine/core-modules/candidate-data-sources/services/data-sources/base-data-source-transformer.service';
import { DataProcessingUtils } from 'src/engine/core-modules/candidate-data-sources/utils/data-processing.utils';
import {
  compactNaukriOtherFields,
  describeNaukriFieldsForJudge,
  NAUKRI_JUDGED_FIELDS,
  NAUKRI_NOT_JUDGED_FIELDS,
  naukriDraftEvidence,
  SCREENING_ANSWER_PREFIX,
} from 'src/engine/core-modules/tool/tools/save-naukri-profile-tool/naukri-draft-to-outreach-row.util';

const listingRow = {
  jsUserName: 'Test Person',
  jobTitle: 'Plant Head',
  employment: {
    current: {
      designation: 'Plant Head',
      organization: 'Tile Maker',
      startDate: '2018-04-01',
      endDate: '',
    },
    previous: {
      designation: 'GM Production',
      organization: 'Tile Maker',
      startDate: '2012-04-01',
      endDate: '2018-03-01',
    },
  },
  historicalEmployment: [
    {
      designation: 'Manager',
      organization: 'Insulator Maker',
      startDate: '2004-01-01',
      endDate: '2012-03-01',
    },
  ],
  experience: { years: 22, months: 0 },
  ctcInfo: { lacs: '45', thousands: '0', currency: 'INR' },
  expectedCtcLacs: '55',
  expectedCtcThousands: '50',
  noticePeriod: 3,
  currentLocation: 'Morbi',
  preferredLocations: 'Pune, Nashik',
  industry: 'Ceramics',
  keySkills: 'kiln, glazing',
  focusedSkills: 'lean',
  interestedSkills: 'automation',
  assessedAndVerifiedSkills: { 'Six Sigma': {} },
  certifications: 'Six Sigma Black Belt',
  education: {
    ug: {
      institute: 'IIT Delhi',
      course: 'B.Tech',
      specialization: 'Ceramic Engineering',
      year: 2000,
    },
    pg: {
      institute: 'IIM Ahmedabad',
      course: 'MBA',
      specialization: 'Operations',
      year: 2006,
    },
    ppg: {
      institute: 'IISc',
      course: 'PhD',
      specialization: 'Materials',
      year: 2010,
    },
  },
  profileTags: [{ id: 1, label: 'Top Institute' }],
  instituteTopTags: ['IIT'],
  immediateAvailabilty: true,
  modifyDateLabel: '10 Dec 2026',
  activeDateMillis: Date.UTC(2026, 11, 19, 8),
};

describe('ResdexNaukriTransformerService', () => {
  const draft = new ResdexNaukriTransformerService(
    new DataProcessingUtils(),
  ).transformToUserProfile(listingRow, {} as TransformationContext);

  it('should keep notice period, last active date and expected pay', () => {
    expect(compactNaukriOtherFields(draft)).toMatchObject({
      noticePeriod: '2 Months',
      lastActive: '2026-12-19',
      expectedSalary: 5_550_000,
    });
  });

  it('should show the judge every job with its dates', () => {
    const evidence = naukriDraftEvidence(draft);

    expect(evidence).toContain('current pay 45 lakh');
    expect(evidence).toContain('expected pay 55.5 lakh');
    expect(evidence).toContain('Plant Head @ Tile Maker (2018-04 to now)');
    expect(evidence).toContain('GM Production @ Tile Maker');
    expect(evidence).toContain('Manager @ Insulator Maker');
  });

  it('should show the judge every field Naukri gave, education and preferred locations included', () => {
    const evidence = describeNaukriFieldsForJudge(
      compactNaukriOtherFields(draft),
    );

    for (const fact of [
      'Preferred locations: Pune, Nashik',
      'Current location: Morbi',
      'B.Tech in Ceramic Engineering @ IIT Delhi',
      'MBA in Operations @ IIM Ahmedabad',
      'PhD in Materials @ IISc',
      'Manager @ Insulator Maker',
      'Certifications: Six Sigma Black Belt',
      'Assessed and verified skills: Six Sigma',
      'Skills of interest: automation',
      'Immediately available: yes',
      'Last active on Naukri: 2026-12-19',
      'Expected pay: expected pay 55.5 lakh',
      'Naukri profile tags: Top Institute',
    ]) {
      expect(evidence).toContain(fact);
    }
  });

  // A key compactNaukriOtherFields writes but neither list names would never
  // reach the judge: this fails until the new key is placed in one of them
  it('should place every kept Naukri field in the judged or the not-judged list', () => {
    const fullDraft = {
      ...draft,
      phoneNumber: '1',
      profileUrl: 'https://x',
      hiringNaukriUrl: { primaryLinkLabel: '', primaryLinkUrl: 'https://y' },
      resumeDownloadUrl: 'https://z',
      resumeHeadline: 'h',
      profileTitle: 't',
      homeTown: 'Rajkot',
      languages: ['Gujarati'],
      fresher: true,
      additionalData: { appliedDate: '2026-12-01', candidateType: 'Applied' },
      qaFields: { 'Ans(Relocate?)': 'Yes' },
    };
    const known = new Set([
      ...NAUKRI_JUDGED_FIELDS.map(([key]) => key),
      ...NAUKRI_NOT_JUDGED_FIELDS,
    ]);
    const unplaced = Object.keys(compactNaukriOtherFields(fullDraft)).filter(
      (key) => !known.has(key) && !key.startsWith(SCREENING_ANSWER_PREFIX),
    );

    expect(unplaced).toEqual([]);
  });
});
