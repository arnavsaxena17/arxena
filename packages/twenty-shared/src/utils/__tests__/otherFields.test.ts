import {
  buildOtherFieldsFromUnmapped,
  toCanonicalOtherFieldsKey,
  toOtherFieldsKeyFingerprint,
} from '../otherFields';

describe('toCanonicalOtherFieldsKey', () => {
  it('should fold snake_case and camelCase spellings into one key', () => {
    expect(toCanonicalOtherFieldsKey('inferred_years_experience')).toBe(
      'inferredYearsExperience',
    );
    expect(toCanonicalOtherFieldsKey('inferredYearsExperience')).toBe(
      'inferredYearsExperience',
    );
    expect(toCanonicalOtherFieldsKey('fitment_score')).toBe('fitmentScore');
  });

  it('should map source-specific names to the draft key', () => {
    expect(toCanonicalOtherFieldsKey('experienceYears')).toBe(
      'inferredYearsExperience',
    );
    expect(toCanonicalOtherFieldsKey('city')).toBe('locationName');
    expect(toCanonicalOtherFieldsKey('current_company_name')).toBe(
      'jobCompanyName',
    );
    expect(toCanonicalOtherFieldsKey('key_skills')).toBe('keySkills');
  });

  it('should leave question keys alone', () => {
    const question = 'Q: What is your current and expected CTC?';

    expect(toCanonicalOtherFieldsKey(question)).toBe(question);
  });
});

describe('buildOtherFieldsFromUnmapped', () => {
  it('should exclude camelCase draft keys whose snake_case form is excluded', () => {
    const otherFields = buildOtherFieldsFromUnmapped([
      { key: 'fullName', value: 'Asha Rao' },
      { key: 'experienceStats', value: { years: 4 } },
      { key: 'uploadCount', value: 3 },
      { key: 'creationSource', value: 'resdex_naukri' },
      { key: 'noticePeriod', value: '30 days' },
    ]);

    expect(otherFields).toEqual({ notice_period: '30 days' });
  });
});

describe('toOtherFieldsKeyFingerprint', () => {
  it('should give abbreviated and spelled-out keys one fingerprint', () => {
    expect(toOtherFieldsKeyFingerprint('exp15Plus')).toBe(
      toOtherFieldsKeyFingerprint('experience15Plus'),
    );
    expect(toOtherFieldsKeyFingerprint('experience_15_plus')).toBe(
      toOtherFieldsKeyFingerprint('experience15Plus'),
    );
    expect(toOtherFieldsKeyFingerprint('yrs_of_exp')).toBe(
      toOtherFieldsKeyFingerprint('experience_years'),
    );
  });

  it('should ignore word order and plurals', () => {
    expect(toOtherFieldsKeyFingerprint('insulatorSanitary')).toBe(
      toOtherFieldsKeyFingerprint('sanitary_insulators'),
    );
  });

  it('should singularize without breaking words that end in s', () => {
    expect(toOtherFieldsKeyFingerprint('industries')).toBe('industry');
    expect(toOtherFieldsKeyFingerprint('experience15Plus')).toBe(
      '15_experience_plus',
    );
    expect(toOtherFieldsKeyFingerprint('visaStatus')).toBe('status_visa');
  });

  it('should keep different facts apart', () => {
    expect(toOtherFieldsKeyFingerprint('experience15Plus')).not.toBe(
      toOtherFieldsKeyFingerprint('experience10Plus'),
    );
    expect(toOtherFieldsKeyFingerprint('ceramicEmployerOps')).not.toBe(
      toOtherFieldsKeyFingerprint('ceramicInsulatorSanitary'),
    );
  });
});
