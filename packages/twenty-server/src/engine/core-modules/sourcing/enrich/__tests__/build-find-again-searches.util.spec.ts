import { type OutreachEphemeralPerson } from 'src/engine/core-modules/outreach-command/services/outreach-people-cache.service';
import { buildFindAgainSearches } from 'src/engine/core-modules/sourcing/enrich/build-find-again-searches.util';

const row = (
  overrides: Partial<OutreachEphemeralPerson>,
  otherFields: Record<string, unknown> = {},
) =>
  ({
    id: 'row',
    name: 'Asha Verma',
    title: 'Plant Head',
    companyName: 'Kiln Works Pvt. Ltd.',
    ...overrides,
    otherFields: { inferredYearsExperience: 20, ...otherFields },
  }) as OutreachEphemeralPerson;

describe('buildFindAgainSearches', () => {
  it('should search one person by employer, title and years, never by name', () => {
    const searches = buildFindAgainSearches(
      [
        row(
          {},
          {
            experience: [
              { company: 'Kiln Works Pvt Ltd' },
              { company: 'Old Tiles Limited' },
            ],
            education: [{ institute: 'IIT (BHU)' }],
          },
        ),
      ],
      1,
    );

    expect(searches).toEqual([
      {
        search: {
          keywords: '"Kiln Works"',
          designation: '"Plant Head"',
          minExperience: 19,
          maxExperience: 21,
          activeIn: 'All resumes',
        },
        people: [expect.objectContaining({ id: 'row' })],
        narrowedKeywords: '"Kiln Works" AND ("Old Tiles" OR "IIT BHU")',
        ifNotFound: ['"Kiln Works" AND "Old Tiles"'],
      },
    ]);
    expect(JSON.stringify({ ...searches[0], people: undefined })).not.toContain(
      'Asha',
    );
  });

  it('should share a search between people with similar years', () => {
    const searches = buildFindAgainSearches(
      [
        row({ companyName: 'A' }, { inferredYearsExperience: 30 }),
        row({ companyName: 'B' }, { inferredYearsExperience: 16 }),
        row(
          { companyName: 'C', title: 'GM Operations' },
          { inferredYearsExperience: 18 },
        ),
      ],
      2,
    );

    expect(searches).toEqual([
      {
        search: {
          keywords: '("B" OR "C")',
          designation: '("Plant Head" OR "GM Operations")',
          minExperience: 15,
          maxExperience: 19,
          activeIn: 'All resumes',
        },
        people: [
          expect.objectContaining({ companyName: 'B' }),
          expect.objectContaining({ companyName: 'C' }),
        ],
      },
      expect.objectContaining({
        search: expect.objectContaining({ keywords: '"A"' }),
      }),
    ]);
  });

  it('should leave the title filter out when one of them has no title', () => {
    expect(
      buildFindAgainSearches(
        [row({ companyName: 'A' }), row({ companyName: 'B', title: '' })],
        2,
      )[0].search.designation,
    ).toBeUndefined();
  });

  it('should drop the town from an employer and read jobs saved as objects', () => {
    expect(
      buildFindAgainSearches(
        [
          row(
            { companyName: 'Aditya Birla Insulators,Rishra' },
            {
              experience: [{ company: { name: 'Old Tiles Ltd., Morbi' } }],
              education: [{ institute: { name: 'JNTU' } }],
            },
          ),
        ],
        1,
      )[0],
    ).toMatchObject({
      search: { keywords: '"Aditya Birla Insulators"' },
      narrowedKeywords: '"Aditya Birla Insulators" AND ("Old Tiles" OR "JNTU")',
    });
  });

  it('should search a CRM candidate, then by former employers in case they moved', () => {
    expect(
      buildFindAgainSearches(
        [
          {
            title: 'Manufacturing Head',
            companyName: 'Acme Castings Ltd',
            otherFields: {
              inferred_years_experience: 27,
              experience: [
                { company: { name: 'Acme Castings Ltd' } },
                { company: { name: 'Beta Alloys (P) LTD' } },
                { company: { name: 'Gamma Global Ltd' } },
              ],
            },
          },
        ],
        1,
      )[0],
    ).toMatchObject({
      search: {
        keywords: '"Acme Castings"',
        designation: '"Manufacturing Head"',
        minExperience: 26,
        maxExperience: 28,
      },
      ifNotFound: [
        '"Acme Castings" AND "Beta Alloys"',
        '"Beta Alloys" AND "Gamma Global"',
      ],
    });
  });

  it('should skip a person with nothing to search on', () => {
    expect(buildFindAgainSearches([row({ companyName: '' })], 1)).toEqual([]);
  });
});
