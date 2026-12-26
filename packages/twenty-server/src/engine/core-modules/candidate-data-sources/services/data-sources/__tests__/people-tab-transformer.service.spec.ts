import {
  PeopleTabTransformerService,
  resolvePeopleTabRowSource,
} from 'src/engine/core-modules/candidate-data-sources/services/data-sources/people-tab-transformer.service';
import { DataProcessingUtils } from 'src/engine/core-modules/candidate-data-sources/utils/data-processing.utils';

describe('PeopleTabTransformerService', () => {
  const transformer = new PeopleTabTransformerService(
    new DataProcessingUtils(),
  );
  const context = {
    projectId: 'project-1',
    jobName: 'Ops Head',
    userId: 'member-1',
    dataSource: 'people_tab',
    timestamp: new Date().toISOString(),
  };

  it('should keep the Naukri source and fields of a Resdex tab row', () => {
    const draft = transformer.transformToUserProfile(
      {
        id: 'tab-row-1',
        name: 'Pradosh Kumar Sahoo',
        title: 'Plant Head',
        companyName: 'Modern Insulators',
        linkedinUrl: '',
        email: '',
        dataSource: 'resdex_naukri',
        uniqueStringKey: 'resdex|abc',
        phoneNumber: '9876543210',
        profileUrl: 'https://resdex.naukri.com/v2/preview?uniqId=abc',
        inferredYearsExperience: 22,
        inferredSalary: 3500000,
        keySkills: 'Plant Operations, Insulators',
        locationName: 'Bhopal',
        experience: [
          {
            title: { name: 'Plant Head' },
            company: { name: 'Modern Insulators' },
          },
        ],
        fitmentOutcome: 'pass',
      },
      context,
    );

    expect(draft.dataSource).toBe('resdex_naukri');
    expect((draft as unknown as { source?: string }).source).toBe(
      'resdex_naukri',
    );
    expect(draft.dataSources).toEqual(['resdex_naukri']);
    expect(draft.uniqueStringKey).toBe('resdex|abc');
    expect(draft.fullName).toBe('Pradosh Kumar Sahoo');
    expect(draft.jobTitle).toBe('Plant Head');
    expect(draft.jobCompanyName).toBe('Modern Insulators');
    expect(draft.phoneNumber).toBe('+919876543210');
    expect(draft.profileUrl).toContain('resdex.naukri.com');
    expect(draft.inferredYearsExperience).toBe(22);
    expect(draft.keySkills).toBe('Plant Operations, Insulators');
    expect(draft.locationName).toBe('Bhopal');
    expect(draft.experience).toHaveLength(1);
    // The tab key is not a CRM id
    expect(draft.id).toBe('');
  });

  it('should keep every judged Naukri field when saving a tab row', () => {
    const draft = transformer.transformToUserProfile(
      {
        name: 'Gavendra Singh',
        dataSource: 'resdex_naukri',
        preferredLocations: 'Manesar, Bawal',
        noticePeriod: '2 Months',
        lastActive: '2026-12-22',
        profileUpdated: 'Modified yesterday',
        about: 'Quality head',
        profileTags: ['Premium'],
        expectedSalary: 6000000,
      },
      context,
    ) as unknown as Record<string, unknown>;

    expect(draft.preferredLocations).toBe('Manesar, Bawal');
    expect(draft.noticePeriod).toBe('2 Months');
    expect(draft.lastActive).toBe('2026-12-22');
    expect(draft.profileUpdated).toBe('Modified yesterday');
    expect(draft.about).toBe('Quality head');
    expect(draft.profileTags).toEqual(['Premium']);
    expect(draft.expectedSalary).toBe(6000000);
  });

  it('should count years from experience dates, not from the number of jobs', () => {
    const draft = transformer.transformToUserProfile(
      {
        name: 'Asha Rao',
        title: 'COO',
        companyName: 'Acme',
        experience: [
          {
            title: { name: 'COO' },
            company: { name: 'Acme' },
            startDate: '2016-01-01',
            endDate: '2026-01-01',
          },
          {
            title: { name: 'Plant Head' },
            company: { name: 'Beta' },
            startDate: '2010-01-01',
            endDate: '2016-01-01',
          },
        ],
      },
      context,
    );

    expect(draft.inferredYearsExperience).toBe(16);
  });

  it('should leave years unset when no experience entry has dates', () => {
    const draft = transformer.transformToUserProfile(
      {
        name: 'Asha Rao',
        experience: [
          { title: { name: 'COO' }, company: { name: 'Acme' } },
          { title: { name: 'GM' }, company: { name: 'Beta' } },
        ],
      },
      context,
    );

    expect(draft.inferredYearsExperience).toBeNull();
  });

  it('should infer LinkedIn for a row with a profile URL and no source', () => {
    const draft = transformer.transformToUserProfile(
      {
        name: 'Asha Rao',
        title: 'COO',
        companyName: 'Acme',
        linkedinUrl: 'https://www.linkedin.com/in/asha-rao',
        email: 'asha@acme.com',
        experience: 'Acme (current)',
      },
      context,
    );

    expect(draft.dataSource).toBe('linkedin_search');
    expect(draft.linkedinUrl).toBe('https://www.linkedin.com/in/asha-rao');
    expect(draft.emailAddress).toBe('asha@acme.com');
    expect(draft.experience).toEqual([]);
  });

  it('should fall back to an upload for a row with neither', () => {
    expect(resolvePeopleTabRowSource({ name: 'No Source' })).toBe(
      'data_upload',
    );
    expect(
      resolvePeopleTabRowSource({ name: 'Bad', dataSource: 'people_tab' }),
    ).toBe('data_upload');
  });
});
