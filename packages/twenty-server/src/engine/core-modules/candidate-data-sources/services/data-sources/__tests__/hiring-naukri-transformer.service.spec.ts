import { type TransformationContext } from 'src/engine/core-modules/candidate-data-sources/services/data-sources/base-data-source-transformer.service';
import { HiringNaukriTransformerService } from 'src/engine/core-modules/candidate-data-sources/services/data-sources/hiring-naukri-transformer.service';
import { DataProcessingUtils } from 'src/engine/core-modules/candidate-data-sources/utils/data-processing.utils';
import {
  compactNaukriOtherFields,
  describeNaukriFieldsForJudge,
  NAUKRI_JUDGED_FIELDS,
  NAUKRI_NOT_JUDGED_FIELDS,
  SCREENING_ANSWER_PREFIX,
} from 'src/engine/core-modules/tool/tools/save-naukri-profile-tool/naukri-draft-to-outreach-row.util';

const transformer = new HiringNaukriTransformerService(
  new DataProcessingUtils(),
);

const judgeTextOf = (raw: Record<string, unknown>): string =>
  describeNaukriFieldsForJudge(
    compactNaukriOtherFields(
      transformer.transformToUserProfile(raw, {} as TransformationContext),
    ),
  );

// Columns of the applies Excel export, as sheet_to_json reads them
const excelRow = {
  'Job Title': 'Head - Marketing',
  'Date of application': '03-Jul-2026',
  Name: 'Test Applicant',
  'Email ID': 'applicant@example.com',
  'Phone Number': '9000000000',
  'Current Location': 'Ahmedabad',
  'Preferred Locations': 'Ahmedabad, Pune, Mumbai',
  'Total Experience': '13 Year(s) 6 Month(s)',
  'Curr. Company name': 'Some Bank',
  'Curr. Company Designation': 'Assistant Vice President',
  'Annual Salary': 'Rs 20.5 Lakhs',
  'Notice period/ Availability to join': '1 Months',
  'Resume Headline': 'Branch head with 13 years in retail banking',
  'Under Graduation degree': 'B.Com - Commerce',
  'UG University/institute Name': 'Gujarat University',
  'PG specialization': 'Marketing',
  'PG university/institute name': 'Nirma University',
  'Doctorate specialization': 'NA',
  'Doctorate university/institute name': 'NA',
  'Home Town/City': 'Udaipur',
  'Date of Birth': '01-Jun-1984',
  'Latest Pipeline Stage': 'Shortlisted',
  'Comment 1': 'Strong on channel sales',
  'Comment 2': 'NA',
  // Questions differ per job: every Ans(...) column is read, whatever it asks
  'Ans(Are you okay to relocate to Mumbai?)': 'Yes',
  'Ans(How many people report to you?)': '90',
  'Ans(Which B2B channels have you run?)': 'NA',
  'Candidate profile': 'View profile',
};

// One application of the applies-list JSON, after the sandbox script's
// inbox_row: its Excel-shaped keys plus every other field it carried
const inboxRow = {
  Name: 'Test Applicant',
  'Curr. Company name': 'Pharma Co',
  'Curr. Company Designation': 'Lead - Strategy',
  'Total Experience': '8.5',
  'Current Location': 'Chennai',
  'Preferred Locations': 'Chennai, Bengaluru, Dubai',
  'Annual Salary': '3550000',
  'Key Skills': 'Corporate Strategy, Market Entry',
  'Notice period/ Availability to join': '3 Months',
  Industry: 'Pharmaceutical & Life Sciences',
  'Applies folder': 'Others',
  summary: 'Strategy lead; ex management consultant',
  profileSummary: 'Seasoned professional in corporate strategy',
  functionalArea: 'Strategic & Top Management',
  role: 'Strategic Management - Other',
  highestDegree: 'MBA/PGDM',
  mayAlsoKnowSkills: 'Business Planning, Management Consulting',
  certifications: ['PROSCI Change Management'],
  assessedSkills: [{ assessedSkill: 'Data Structures', vendorName: 'X' }],
  airexProfileTags: [{ id: 1, label: 'Actively applying' }],
  activeDateLabel: 'Active in last 7 days',
  lastActiveOnResdex: '2026-08-27 01:14:55',
  addedOn: '2026-07-11 19:02:27',
  isCurrentlyUnemployed: true,
  matchTags: { expMatch: 'non-matching', locationMatch: 'matching' },
  ctc: { lacs: 35, thousands: 50, currency: 'INR', absolute: 3550000 },
  expectedCtc: { lacs: 65, thousands: 0, currency: 'INR', absolute: 6500000 },
  experience: { years: 8, months: 6 },
  workExp: [
    {
      designation: 'Lead - Strategy',
      company: 'Pharma Co',
      workingFrom: '2023-06',
      workingTo: null,
      current: '1',
      jobProfile: 'Leads new initiatives for Europe',
    },
    {
      designation: 'Deputy Director',
      company: 'Edtech Co',
      workingFrom: '2020-11',
      workingTo: '2023-06',
      deptName: 'Sales Strategy',
    },
    {
      designation: 'Analyst',
      company: 'Consulting Co',
      workingFrom: '2015-04-01',
      workingTo: '2015-06-01',
      isInternshipExp: true,
    },
  ],
  education: [
    {
      degreeType: 'Post Graduates',
      degree: 'MBA/PGDM',
      specialization: 'Finance',
      institute: 'IIM Bangalore',
      courseType: 'Full Time',
      year: 2019,
      marks: '3.24',
    },
    {
      degreeType: 'Graduates',
      degree: 'B.Tech/B.E.',
      specialization: 'Mechanical',
      institute: 'NIT Trichy',
      courseType: 'Full Time',
      year: 2015,
    },
  ],
};

describe('HiringNaukriTransformerService', () => {
  it('should send every Excel column and each screening question with its answer to the judge', () => {
    const text = judgeTextOf(excelRow);

    for (const fact of [
      'Preferred locations: Ahmedabad, Pune, Mumbai',
      'Total experience (years): 13.5',
      'Current pay: current pay 20.5 lakh',
      'Notice period: 1 Months',
      'Resume headline: Branch head with 13 years in retail banking',
      'B.Com - Commerce @ Gujarat University',
      'Post Graduate in Marketing @ Nirma University',
      'Home town: Udaipur',
      'Applied on: 03-Jul-2026',
      'Pipeline stage: Shortlisted',
      'Recruiter comments: Strong on channel sales',
      'Screening Q: Are you okay to relocate to Mumbai? A: Yes',
      'Screening Q: How many people report to you? A: 90',
    ]) {
      expect(text).toContain(fact);
    }

    // NA cells are blank; birth date, contacts and the job applied to are not evidence
    expect(text).not.toContain('Doctorate');
    expect(text).not.toContain('Which B2B channels');
    expect(text).not.toContain('Comment 2');
    expect(text).not.toContain('1984');
    expect(text).not.toContain('applicant@example.com');
    expect(text).not.toContain('9000000000');
  });

  it('should send every field of an applies-list JSON application to the judge', () => {
    const text = judgeTextOf(inboxRow);

    for (const fact of [
      'About (written by the candidate): Strategy lead; ex management consultant',
      'Naukri profile summary: Seasoned professional in corporate strategy',
      'Functional area: Strategic & Top Management',
      'Role: Strategic Management - Other',
      'Currently unemployed: yes',
      'Total experience (years): 8.5',
      'Current pay: current pay 35.5 lakh',
      'Expected pay: expected pay 65 lakh',
      'Last active on Naukri: 2026-08-27',
      'Naukri activity: Active in last 7 days',
      'Applied on: 2026-07-11 19:02:27',
      'Preferred locations: Chennai, Bengaluru, Dubai',
      'Post Graduates: MBA/PGDM (Full Time) in Finance @ IIM Bangalore (2019) marks 3.24',
      'Graduates: B.Tech/B.E. (Full Time) in Mechanical @ NIT Trichy',
      'Lead - Strategy @ Pharma Co (2023-06 to now), Leads new initiatives for Europe',
      'Deputy Director @ Edtech Co (2020-11 to 2023-06), department Sales Strategy',
      'Analyst (internship) @ Consulting Co',
      'Certifications: PROSCI Change Management',
      'Assessed and verified skills: Data Structures',
      'Naukri profile tags: Actively applying',
      "Naukri's own match against the job: expMatch non-matching, locationMatch matching",
      'May also know: Business Planning, Management Consulting',
      'Key skills: Corporate Strategy, Market Entry',
    ]) {
      expect(text).toContain(fact);
    }
  });

  it('should put education ahead of a long work history', () => {
    const text = judgeTextOf(inboxRow);

    expect(text.indexOf('Education:')).toBeLessThan(
      text.indexOf('Work history:'),
    );
  });

  // A key compactNaukriOtherFields writes but neither list names would never
  // reach the judge: this fails until the new key is placed in one of them
  it('should place every kept Hiring field in the judged or the not-judged list', () => {
    const known = new Set([
      ...NAUKRI_JUDGED_FIELDS.map(([key]) => key),
      ...NAUKRI_NOT_JUDGED_FIELDS,
    ]);

    for (const raw of [excelRow, inboxRow]) {
      const unplaced = Object.keys(
        compactNaukriOtherFields(
          transformer.transformToUserProfile(raw, {} as TransformationContext),
        ),
      ).filter(
        (key) => !known.has(key) && !key.startsWith(SCREENING_ANSWER_PREFIX),
      );

      expect(unplaced).toEqual([]);
    }
  });
});
