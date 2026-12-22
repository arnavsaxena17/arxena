import { type OutreachEphemeralPerson } from 'src/engine/core-modules/outreach-command/services/outreach-people-cache.service';
import { buildTabRowFinder } from 'src/engine/core-modules/outreach-command/utils/find-tab-row.util';

const row = (
  id: string,
  name: string,
  companyName: string,
  rest: Partial<OutreachEphemeralPerson> = {},
) =>
  ({
    id,
    name,
    title: 'Plant Head',
    companyName,
    linkedinUrl: '',
    ...rest,
  }) as OutreachEphemeralPerson;

describe('buildTabRowFinder', () => {
  it('should find a person by profile URL when the save shortened the name', () => {
    const find = buildTabRowFinder([
      row('tab', 'Arun J Lath', 'Kajaria Ceramics Limited', {
        linkedinUrl: 'https://www.linkedin.com/in/arun-j-lath-9083b9103',
      }),
    ]);

    expect(
      find({
        name: 'Arun Lath',
        linkedinUrl: 'https://linkedin.com/in/arun-j-lath-9083b9103',
      })?.id,
    ).toBe('tab');
  });

  it('should find a Naukri person by the saved key', () => {
    const find = buildTabRowFinder([
      row('tab', 'A Rao', 'Cera', {
        otherFields: { uniqueStringKey: 'araocera' },
      }),
    ]);

    expect(find({ name: 'Other', uniqueStringKey: 'araocera' })?.id).toBe(
      'tab',
    );
  });

  it('should find a close name at the same employer only when there is one', () => {
    const saved = {
      name: 'Sibendranath Chowdhury',
      companyName: 'Kajaria sanitaryware Pvt. Ltd.',
    };
    const people = [
      row('tab', 'sibendranath roy chowdhury', 'Kajaria Sanitaryware'),
    ];

    expect(buildTabRowFinder(people)(saved)?.id).toBe('tab');
    expect(
      buildTabRowFinder([
        ...people,
        row('two', 'Sibendranath K Chowdhury', 'Kajaria Sanitaryware'),
      ])(saved),
    ).toBeUndefined();
  });

  it('should not match a namesake at another employer', () => {
    const find = buildTabRowFinder([
      row('tab', 'Devendra Sharma', 'Modern Insulators'),
    ]);

    expect(
      find({ name: 'Devendra Sharma', companyName: 'Kena Ad Coaters' }),
    ).toBeUndefined();
  });
});
