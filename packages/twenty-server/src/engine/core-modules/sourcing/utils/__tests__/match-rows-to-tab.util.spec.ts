import { type OutreachRow } from 'src/engine/core-modules/outreach-command/rows/outreach-rows.types';
import { matchRowsToTab } from 'src/engine/core-modules/sourcing/utils/match-rows-to-tab.util';
import { toEphemeralPerson } from 'src/engine/core-modules/tool/tools/outreach-target-people-tool/upsert-outreach-target-people-tool';

const row = (key: string, name: string, companyName: string) =>
  ({
    key,
    name,
    companyName,
    title: 'Plant Head',
    linkedinUrl: `https://www.linkedin.com/in/${key}`,
    email: '',
  }) as OutreachRow;

describe('matchRowsToTab', () => {
  const tab = [
    toEphemeralPerson({
      id: 'naukri-1',
      name: 'Pankaj Nath Gaur',
      companyName: 'Somany Ceramics Ltd',
    }),
    toEphemeralPerson({ id: 'naukri-2', name: 'Rahul Singh' }),
  ];

  it('should find a person another database already put on the tab', () => {
    const matches = matchRowsToTab(tab, [
      row('pankaj', 'Pankaj Nath Gaur', 'Somany Ceramics'),
      row('new-person', 'Asha Rao', 'Cera Sanitaryware'),
    ]);

    expect([...matches]).toEqual([['pankaj', 'naukri-1']]);
  });

  it('should not match a namesake when neither row names an employer', () => {
    expect(matchRowsToTab(tab, [row('rahul', 'Rahul Singh', '')]).size).toBe(0);
  });
});
