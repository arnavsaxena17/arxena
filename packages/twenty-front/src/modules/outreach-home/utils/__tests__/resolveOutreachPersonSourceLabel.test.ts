import { type OutreachPersonRow } from '@/outreach-home/types/outreach-home.types';
import { resolveOutreachPersonSourceLabel } from '@/outreach-home/utils/resolveOutreachPersonSourceLabel';

const person = (overrides: Partial<OutreachPersonRow>): OutreachPersonRow => ({
  id: 'row-1',
  name: 'Someone',
  title: '',
  companyId: '',
  companyName: '',
  linkedinUrl: '',
  warmPath: '—',
  stage: 'QUEUED',
  email: '',
  ...overrides,
});

describe('resolveOutreachPersonSourceLabel', () => {
  it('should name the Naukri portal of a tab row', () => {
    expect(
      resolveOutreachPersonSourceLabel(
        person({ otherFields: { dataSource: 'resdex_naukri' } }),
      ),
    ).toBe('Naukri Resdex');
  });

  it('should prefer the candidate source of a CRM row', () => {
    expect(
      resolveOutreachPersonSourceLabel(
        person({
          source: 'hiring_naukri',
          otherFields: { data_source: 'resdex_naukri' },
        }),
      ),
    ).toBe('Naukri Hiring');
  });

  it('should add the search provider of a sourcing row', () => {
    expect(
      resolveOutreachPersonSourceLabel(
        person({
          otherFields: {
            dataSource: 'linkedin_search',
            sourcingProvider: 'bright_data',
          },
        }),
      ),
    ).toBe('LinkedIn search · Bright Data');
  });

  it('should show the provider alone when the row has no source', () => {
    expect(
      resolveOutreachPersonSourceLabel(
        person({ otherFields: { sourcingProvider: 'web_llm' } }),
      ),
    ).toBe('Web');
    expect(resolveOutreachPersonSourceLabel(person({}))).toBe('');
  });

  it('should call an unstamped row with a LinkedIn profile LinkedIn', () => {
    expect(
      resolveOutreachPersonSourceLabel(
        person({ linkedinUrl: 'https://www.linkedin.com/in/someone' }),
      ),
    ).toBe('LinkedIn');
  });
});
