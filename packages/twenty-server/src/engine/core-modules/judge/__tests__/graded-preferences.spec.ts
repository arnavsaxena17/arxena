import {
  buildSnapshotCriteriaFromSpec,
  scoringOfSpec,
  toSourcingJudgeSubject,
} from 'src/engine/core-modules/judge/sourcing-judge.service';
import { type SourcingSpec } from 'src/engine/core-modules/outreach-command/utils/sourcing-spec.util';

const specOf = (overrides: Partial<SourcingSpec>): SourcingSpec => ({
  hard: [],
  soft: [],
  exclusions: [],
  normalized: { titles: [], industries: [] },
  target: { count: null },
  coverage: 'best_effort',
  ...overrides,
});

describe('graded preferences', () => {
  // Three unrelated roles: a finance head, a nurse and a sales lead
  const spec = specOf({
    soft: [
      {
        field: 'salary',
        userWords: 'ideally 60 to 80 L',
        normalized: [],
        range: { max: 90, idealMin: 60, idealMax: 80 },
        weight: 40,
      },
      {
        field: 'location',
        userWords: 'close to the hospital',
        normalized: [],
        tiers: {
          direct: ['pune'],
          adjacent: ['nashik'],
          notRelevant: ['delhi'],
        },
      },
      { field: 'skill', userWords: 'SaaS selling', normalized: [] },
    ],
  });
  const dimensionOf = (key: string) =>
    scoringOfSpec(spec).dimensions.find((dimension) => dimension.key === key);

  it('should have the model grade a preference with a range or places', () => {
    expect(dimensionOf('salary')).toEqual({
      key: 'salary',
      weight: 40,
      anchors: {
        high: 'fully meets the preference "ideally 60 to 80 L", 60 to 80 lakh rupees a year',
        mid: 'partly meets it, or it is not shown',
        low: 'clearly does not meet it, not up to 90 lakh rupees a year',
      },
    });
    expect(dimensionOf('location')).toEqual({
      key: 'location',
      weight: 10,
      anchors: {
        high: 'fully meets the preference "close to the hospital" (such as pune)',
        mid: 'partly meets it (such as nashik), or it is not shown',
        low: 'clearly does not meet it (such as delhi)',
      },
    });
  });

  it('should not also ask a graded preference as a criterion that can fail', () => {
    expect(
      buildSnapshotCriteriaFromSpec(spec, 'people').map(({ key }) => key),
    ).toEqual(['soft_2_skill']);
  });

  it('should keep two preferences on one field apart', () => {
    const [salary] = spec.soft;
    const keys = scoringOfSpec(
      specOf({ soft: [salary, salary] }),
    ).dimensions.map(({ key }) => key);

    expect(keys.slice(-2)).toEqual(['salary', 'salary_2']);
  });

  it('should ask one open question when the brief names no dimension', () => {
    const keys = scoringOfSpec(specOf({})).dimensions.map(({ key }) => key);

    expect(keys).toEqual(['overall_fit']);
  });

  it('should rank only on the dimensions the brief names, without those weighted 0', () => {
    const anchors = { high: 'a', mid: 'b', low: 'c' };
    const keys = scoringOfSpec(
      specOf({
        scoring: {
          dimensions: [
            { key: 'quota_attainment', weight: 60, anchors },
            { key: 'tenure', weight: 0, anchors },
          ],
        },
      }),
    ).dimensions.map(({ key }) => key);

    expect(keys).toEqual(['quota_attainment']);
  });

  it('should ask the model a hard limit, with its bounds and places', () => {
    const criteria = buildSnapshotCriteriaFromSpec(
      specOf({
        hard: [
          {
            field: 'experience_years',
            userWords: '15+ years',
            normalized: [],
            range: { min: 15 },
          },
          {
            field: 'location',
            userWords: 'in or near Pune',
            normalized: [],
            tiers: { direct: ['pune'], adjacent: ['nashik'], notRelevant: [] },
          },
        ],
      }),
      'people',
    );

    expect(criteria.map(({ description }) => description)).toEqual([
      'experience_years: 15+ years (≥ 15)',
      'location: in or near Pune (fits: pune; also acceptable: nashik)',
    ]);
  });
});

describe('row facts for the judge', () => {
  it('should show a non-Naukri row the facts it holds only as fields', () => {
    const { evidence } = toSourcingJudgeSubject({
      key: 'a',
      name: 'A',
      about: 'Staff nurse',
      otherFields: {
        experienceYears: 9,
        inferredSalary: 1_200_000,
        noticePeriod: '1 Month',
        preferredLocations: ['Pune', 'Nashik'],
      },
    } as never);

    expect(evidence).toBe(
      'Total experience: 9 years. current pay 12 lakh rupees a year. notice period 1 Month. preferred locations Pune, Nashik. Staff nurse',
    );
  });

  it('should not state the years of a looked-up profile as a total', () => {
    const { evidence } = toSourcingJudgeSubject({
      key: 'a',
      name: 'A',
      about: '',
      otherFields: { foundVia: 'find_people_by_company', experienceYears: 4 },
    } as never);

    expect(evidence).toBe('');
  });
});
