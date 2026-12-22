import { describePublicProfile } from 'src/engine/core-modules/sourcing/target-hunt/public-profile-evidence.util';

describe('describePublicProfile', () => {
  it('should give the years as a minimum with the jobs shown', () => {
    const evidence = describePublicProfile({
      foundVia: 'find_people_by_company',
      experienceYears: 28,
      profile: { experience: 'General Manager @ Sorento Granito' },
    });

    expect(evidence).toContain('at least 28 years');
    expect(evidence).toContain('General Manager @ Sorento Granito');
  });

  it('should say the total is not shown when the profile is empty', () => {
    expect(
      describePublicProfile({
        foundVia: 'find_people_by_company',
        experienceYears: 0,
      }),
    ).toBe('Total experience is not shown on the public profile.');
  });

  it('should add nothing to a row from a search', () => {
    expect(describePublicProfile({ dataSource: 'resdex_naukri' })).toBe('');
  });
});
