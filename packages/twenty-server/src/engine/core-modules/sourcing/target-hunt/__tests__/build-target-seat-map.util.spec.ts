import { buildTargetSeatMap } from 'src/engine/core-modules/sourcing/target-hunt/build-target-seat-map.util';

const person = (
  name: string,
  title: string,
  companyName: string,
  fitmentOutcome?: string,
) =>
  ({
    id: `${name}|${companyName}`,
    name,
    title,
    companyName,
    otherFields: { fitmentOutcome, fitmentReason: `reason for ${name}` },
  }) as never;

const seatOf = (people: never[], name = 'Cera', alsoKnownAs?: string[]) =>
  buildTargetSeatMap(people, [{ name, alsoKnownAs }])[0];

describe('buildTargetSeatMap', () => {
  it('should fill the seat with a passed head-level person', () => {
    expect(
      seatOf([
        person('A', 'Vice President Operations', 'Cera Sanitaryware', 'pass'),
      ]),
    ).toMatchObject({ seat: 'filled', holders: [{ name: 'A' }] });
  });

  it('should keep the seat open when only a deputy passes', () => {
    expect(
      seatOf([
        person('A', 'Assistant General Manager Operations', 'Cera', 'pass'),
        person('B', 'D.G.M. Operations', 'CERA LTD', 'pass'),
      ]),
    ).toMatchObject({
      seat: 'open',
      holders: [],
      juniorPasses: [{ name: 'A' }, { name: 'B' }],
    });
  });

  it('should give the reason for a senior person who did not pass', () => {
    expect(
      seatOf([
        person('A', 'General Manager Operations', 'Cera Ltd.', 'fail'),
        person('B', 'Senior Executive', 'Cera Ltd.', 'fail'),
      ]),
    ).toMatchObject({
      seat: 'open',
      nearMisses: [{ name: 'A', why: 'reason for A' }],
    });
  });

  it('should not match another employer that only contains the name', () => {
    expect(
      seatOf([
        person('A', 'Plant Head', 'Nagarjuna cera chem', 'pass'),
        person('B', 'Plant Head', 'Ceramica Ltd', 'pass'),
      ]),
    ).toMatchObject({ seat: 'open', holders: [] });
  });

  it('should stay open while a named plant has no holder near it', () => {
    const alwarHead = {
      ...(person('A', 'Plant Head', 'Kajaria Ceramics', 'pass') as object),
      otherFields: { fitmentOutcome: 'pass', locationName: 'Alwar' },
    } as never;

    expect(
      buildTargetSeatMap(
        [alwarHead],
        [
          {
            name: 'Kajaria',
            sites: [
              { name: 'Gailpur', nearby: ['Alwar'] },
              { name: 'Sikandrabad' },
            ],
          },
        ],
      )[0],
    ).toMatchObject({ seat: 'open', sitesWithoutHolder: ['Sikandrabad'] });
  });

  it('should match brands and count one person once', () => {
    const map = seatOf(
      [
        person('A Kumar', 'Plant Head', 'Kerovit By Kajaria', 'pass'),
        person('a kumar', 'Plant Head', 'Kajaria Bathware', 'pass'),
        person('B', 'Plant Head', 'Kajaria Ceramics'),
      ],
      'Kajaria',
      ['Kerovit'],
    );

    expect(map.holders).toHaveLength(1);
    expect(map.notYetJudged).toBe(1);
  });
});
