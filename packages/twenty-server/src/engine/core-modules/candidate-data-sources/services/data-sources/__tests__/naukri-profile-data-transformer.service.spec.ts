import { type TransformationContext } from 'src/engine/core-modules/candidate-data-sources/services/data-sources/base-data-source-transformer.service';
import { NaukriProfileDataTransformerService } from 'src/engine/core-modules/candidate-data-sources/services/data-sources/naukri-profile-data-transformer.service';
import { DataProcessingUtils } from 'src/engine/core-modules/candidate-data-sources/utils/data-processing.utils';

const context: TransformationContext = {
  projectId: 'project-1',
  jobName: 'Ops Head',
  userId: 'user-1',
  dataSource: 'profile_data_naukri',
  timestamp: '2026-12-21T00:00:00.000Z',
};

const PROFILE_URL =
  'https://resdex.naukri.com/v3/preview?uniqId=fd4e49c3b6770b4336bf';

describe('NaukriProfileDataTransformerService', () => {
  const transformer = new NaukriProfileDataTransformerService(
    new DataProcessingUtils(),
  );

  it('should not take the page Save button as the candidate name', () => {
    const draft = transformer.transformToUserProfile(
      {
        name: 'Save',
        phone_number: 'View phone number',
        email_address: 'kramesh_me@rediffmail.com',
        candidate_profile: PROFILE_URL,
      },
      context,
    );

    expect(draft.fullName).not.toBe('Save');
    expect(draft.phoneNumber).toBe('');
    expect(draft.profileTitle).toBe('');
    expect(draft.profileUrl).toBe(PROFILE_URL);
  });

  it('should key nameless profiles apart by their Resdex id', () => {
    const first = transformer.transformToUserProfile(
      { name: 'Save', candidate_profile: PROFILE_URL },
      context,
    );
    const second = transformer.transformToUserProfile(
      {
        name: 'Save',
        candidate_profile:
          'https://resdex.naukri.com/v3/preview?uniqId=aa11bb22cc33',
      },
      context,
    );

    expect(first.uniqueStringKey).toBe(
      'profile_data_naukri|resdex:fd4e49c3b6770b4336bf',
    );
    expect(first.uniqueStringKey).not.toBe(second.uniqueStringKey);
  });

  it('should keep the Resdex id when the link comes in profile_url', () => {
    const draft = transformer.transformToUserProfile(
      { name: 'Ramesh Kumar', profile_url: PROFILE_URL },
      context,
    );

    expect(draft.profileUrl).toBe(PROFILE_URL);
  });

  it('should keep a real name and its name-based key', () => {
    const draft = transformer.transformToUserProfile(
      {
        name: 'Ramesh Kumar',
        company_name: 'Modern Insulators',
        phone_number: '9876543210',
        candidate_profile: PROFILE_URL,
      },
      context,
    );

    expect(draft.fullName).toBe('Ramesh Kumar');
    expect(draft.phoneNumber).not.toBe('');
    expect(draft.uniqueStringKey).not.toContain('resdex:');
  });

  it('should map the downloaded profile in resumeData for the judge', () => {
    const resumeData = JSON.stringify({
      gender: 'Male',
      birthDate: '15 Aug 1973',
      maritalStatus: 'Married',
      mailCity: 'Cuttack',
      rawTotalExperience: '29.0',
      farea: 'Production, Manufacturing & Engineering',
      role: 'Plant / Factory Head',
      industryType: 'Building Material',
      rawCtc: '38.5 Lacs',
      expectedCtc: '0 Lacs',
      prefLocation: 'Delhi,Pune,Hyderabad',
      keywords: 'Plant Operations,Vendor Development',
      jobTitle: 'Unit Head with 29 years in Plant Operations',
      summary: 'Accumulated 28 years in cement operations.',
      noticePeriod: '3 Months',
      skills: [{ skill: { label: 'SAP,5S' } }],
      languages: [{ lang: 'English' }, { lang: 'Hindi' }],
      workExperiences: [
        {
          organization: 'Dalmia Cement Bharat Ltd',
          designation: 'Unit Head',
          startDate: "Jun '22",
          endDate: 'till date',
          profile: 'Managing plant activities.',
        },
        {
          organization: 'Shree Cement',
          designation: 'Plant Manager',
          startDate: "Jan '15",
          endDate: "May '22",
        },
      ],
    });

    const draft = transformer.transformToUserProfile(
      {
        name: 'Pankaj Gupta',
        candidate_profile: PROFILE_URL,
        notice_period: '2 Months',
        resumeData,
      },
      context,
    ) as unknown as Record<string, unknown>;

    expect(draft.about).toBe('Accumulated 28 years in cement operations.');
    expect(draft.preferredLocations).toBe('Delhi, Pune, Hyderabad');
    expect(draft.noticePeriod).toBe('3 Months');
    expect(draft.inferredYearsExperience).toBe(29);
    expect(draft.inferredSalary).toBe(3850000);
    expect(draft.expectedSalary).toBeUndefined();
    expect(draft.keySkills).toBe('Plant Operations, Vendor Development');
    expect(draft.resumeHeadline).toBe(
      'Unit Head with 29 years in Plant Operations',
    );
    expect(draft.functionalArea).toBe(
      'Production, Manufacturing & Engineering',
    );
    expect(draft.role).toBe('Plant / Factory Head');
    expect(draft.skills).toBe('SAP,5S');
    expect(draft.languages).toEqual(['English', 'Hindi']);
    expect(draft.jobCompanyName).toBe('Dalmia Cement Bharat Ltd');
    expect(draft.experience).toEqual([
      expect.objectContaining({
        company: { name: 'Dalmia Cement Bharat Ltd' },
        startDate: "Jun '22",
        endDate: null,
        description: 'Managing plant activities.',
      }),
      expect.objectContaining({
        company: { name: 'Shree Cement' },
        endDate: "May '22",
      }),
    ]);
    expect(draft.gender ?? null).toBeNull();
    expect(draft.maritalStatus ?? null).toBeNull();
  });

  it('should keep the page notice period when there is no resumeData', () => {
    const draft = transformer.transformToUserProfile(
      { name: 'Pankaj Gupta', notice_period: '2 Months' },
      context,
    );

    expect(draft.noticePeriod).toBe('2 Months');
  });
});
