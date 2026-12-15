import {
  CANDIDATE_SOURCE_LABELS,
  CANDIDATE_SOURCE_VALUES,
  isCandidateSource,
  resolveCandidateSourceLabel,
  toCandidateSource,
} from '../candidateSource';

describe('candidateSource', () => {
  it('maps every known source to a non-empty label', () => {
    for (const source of CANDIDATE_SOURCE_VALUES) {
      expect(CANDIDATE_SOURCE_LABELS[source].length).toBeGreaterThan(0);
    }
  });

  it('maps linkedin_search to LinkedIn', () => {
    expect(resolveCandidateSourceLabel('linkedin_search')).toBe('LinkedIn');
  });

  it('normalizes case and whitespace', () => {
    expect(toCandidateSource('  LinkedIn ')).toBe('LinkedIn');
    expect(resolveCandidateSourceLabel('APNA')).toBe('Apna');
  });

  it('returns empty for unknown or missing sources', () => {
    expect(toCandidateSource('unknown_source')).toBe('');
    expect(toCandidateSource(null)).toBe('');
    expect(resolveCandidateSourceLabel('unknown_source')).toBe('');
  });

  it('guards known values', () => {
    expect(isCandidateSource('linkedin_search')).toBe(true);
    expect(isCandidateSource('unknown_source')).toBe(false);
  });
});
