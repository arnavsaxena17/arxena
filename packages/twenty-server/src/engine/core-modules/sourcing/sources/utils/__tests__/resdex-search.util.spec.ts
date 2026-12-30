import { type SourcingSpecDraft } from 'src/engine/core-modules/outreach-command/utils/sourcing-spec.util';
import {
  describeResdexSearch,
  resdexSearchRefusal,
} from 'src/engine/core-modules/sourcing/sources/utils/resdex-search.util';

const specWithMinimumYears = (min: number): SourcingSpecDraft => ({
  hard: [
    {
      field: 'experience_years',
      userWords: `${min}+ years`,
      normalized: [],
      range: { min },
    },
  ],
  soft: [],
  exclusions: [],
  normalized: { titles: [], industries: [] },
  target: { count: 20 },
});

describe('resdexSearchRefusal', () => {
  it('should accept a well-formed role search', () => {
    expect(
      resdexSearchRefusal(
        {
          designation:
            '((plant OR factory) AND (head OR manager)) OR "works manager"',
          keywords: 'ceramic OR tiles',
          minExperience: 15,
          maxExperience: 30,
          excludeCompanies: ['Kajaria Ceramics'],
        },
        specWithMinimumYears(15),
      ),
    ).toBeNull();
  });

  it('should refuse a search with neither keywords nor designation', () => {
    expect(resdexSearchRefusal({ minExperience: 5 })).toMatch(
      /keywords or designation/,
    );
  });

  it('should refuse AND NOT, which Resdex rejects', () => {
    expect(resdexSearchRefusal({ keywords: 'tiles AND NOT (sales)' })).toMatch(
      /AND NOT/,
    );
  });

  it('should refuse unbalanced parentheses and quotes', () => {
    expect(resdexSearchRefusal({ designation: '(plant head' })).toMatch(
      /unclosed/,
    );
    expect(resdexSearchRefusal({ designation: '"plant head' })).toMatch(
      /unpaired quote/,
    );
  });

  it('should refuse a minimum experience below the brief', () => {
    expect(
      resdexSearchRefusal(
        { designation: 'plant head', minExperience: 10 },
        specWithMinimumYears(15),
      ),
    ).toMatch(/at least 15 years/);
    expect(
      resdexSearchRefusal(
        { designation: 'plant head' },
        specWithMinimumYears(15),
      ),
    ).toMatch(/at least 15 years/);
  });

  it('should let a lookup go below the brief, since it saves nobody', () => {
    expect(
      resdexSearchRefusal(
        { designation: 'plant head', minExperience: 14, countOnly: true },
        specWithMinimumYears(15),
      ),
    ).toBeNull();
  });

  it('should refuse Boolean in a company name', () => {
    expect(
      resdexSearchRefusal({
        designation: 'plant head',
        companies: ['Kajaria OR Somany'],
      }),
    ).toMatch(/one plain name/);
  });

  it('should refuse inverted ranges', () => {
    expect(
      resdexSearchRefusal({
        designation: 'plant head',
        minExperience: 20,
        maxExperience: 10,
      }),
    ).toMatch(/minExperience is above maxExperience/);
  });
});

describe('describeResdexSearch', () => {
  it('should name the filters that were set', () => {
    expect(
      describeResdexSearch({
        designation: 'plant head',
        minExperience: 15,
        maxExperience: 30,
        locations: ['Pune'],
        activeIn: '6 months',
      }),
    ).toBe('designation: plant head; 15-30 yrs; in Pune; active 6 months');
  });
});
