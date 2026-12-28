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
    otherFields: {
      fitmentOutcome,
      fitmentReason: `reason for ${name}`,
      locationName: 'Pune',
    },
  }) as never;

describe('buildTargetSeatMap', () => {
  it('should list everyone known at the company with title, place and outcome', () => {
    expect(
      buildTargetSeatMap(
        [
          person('A', 'Nursing Superintendent', 'Sunrise Hospitals', 'fail'),
          person('B', 'Assistant Manager', 'SUNRISE HOSPITALS LTD', 'pass'),
          person('C', 'Matron', 'Sunrise Hospitals'),
        ],
        [{ name: 'Sunrise Hospitals' }],
      ),
    ).toEqual([
      {
        company: 'Sunrise Hospitals',
        total: 3,
        people: [
          expect.objectContaining({
            name: 'B',
            title: 'Assistant Manager',
            location: 'Pune',
            outcome: 'pass',
          }),
          expect.objectContaining({ name: 'C', outcome: 'not_judged' }),
          expect.objectContaining({
            name: 'A',
            outcome: 'fail',
            why: 'reason for A',
          }),
        ],
      },
    ]);
  });

  it('should not match another employer that only contains the name', () => {
    expect(
      buildTargetSeatMap(
        [
          person('A', 'Head Chef', 'Hotel Orchid Palace', 'pass'),
          person('B', 'Head Chef', 'Orchidea Foods', 'pass'),
        ],
        [{ name: 'Orchid' }],
      )[0],
    ).toEqual({ company: 'Orchid', total: 0, people: [] });
  });

  it('should match other names and count one person once', () => {
    const [known] = buildTargetSeatMap(
      [
        person('A Kumar', 'Sales Head', 'Bluebell Retail', 'pass'),
        person('a kumar', 'Sales Head', 'Orchid Stores', 'fail'),
      ],
      [{ name: 'Orchid', alsoKnownAs: ['Bluebell'] }],
    );

    expect(known.total).toBe(1);
    expect(known.people[0].outcome).toBe('pass');
  });
});
