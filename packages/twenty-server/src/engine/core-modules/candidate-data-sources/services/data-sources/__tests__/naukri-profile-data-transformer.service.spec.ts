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
});
