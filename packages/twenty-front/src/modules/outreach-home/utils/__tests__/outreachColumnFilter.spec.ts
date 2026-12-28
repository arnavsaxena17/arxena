import {
  type OutreachColumnFilter,
  type OutreachFilterCondition,
  createOutreachFilterMatcher,
  createOutreachValueSearchMatcher,
  detectOutreachColumnValueType,
  getOutreachFilterValueOptions,
  isOutreachConditionComplete,
} from '@/outreach-home/utils/outreachColumnFilter';

const applyFilter = (cellTexts: string[], filter: OutreachColumnFilter) =>
  cellTexts.filter(createOutreachFilterMatcher(filter, cellTexts));

const applyCondition = (
  cellTexts: string[],
  condition: OutreachFilterCondition,
) =>
  applyFilter(cellTexts, {
    columnId: 'column',
    kind: 'condition',
    ...condition,
  });

describe('outreach column filter', () => {
  const companies = ['Hindware', 'Kajaria Ceramics', 'Cera Sanitaryware', ''];

  it.each<[OutreachFilterCondition['operator'], string, string[]]>([
    ['contains', 'CERA', ['Kajaria Ceramics', 'Cera Sanitaryware']],
    ['notContains', 'cera', ['Hindware', '']],
    ['equals', 'hindware', ['Hindware']],
    ['notEquals', 'hindware', ['Kajaria Ceramics', 'Cera Sanitaryware', '']],
    ['beginsWith', 'cera', ['Cera Sanitaryware']],
    ['endsWith', 'ware', ['Hindware', 'Cera Sanitaryware']],
    ['empty', '', ['']],
  ])('should filter text when the operator is %s', (operator, value, kept) => {
    expect(applyCondition(companies, { operator, value })).toEqual(kept);
  });

  it('should join two conditions with and / or', () => {
    const base = {
      columnId: 'company',
      kind: 'condition',
      operator: 'contains',
      value: 'cera',
      secondCondition: { operator: 'endsWith', value: 'ware' },
    } as const;

    expect(applyFilter(companies, { ...base, join: 'and' })).toEqual([
      'Cera Sanitaryware',
    ]);
    expect(applyFilter(companies, { ...base, join: 'or' })).toEqual([
      'Hindware',
      'Kajaria Ceramics',
      'Cera Sanitaryware',
    ]);
  });

  it('should compare and rank numbers when cells are numeric', () => {
    const numbers = ['1,000', '20', '300', '300', 'n/a', ''];

    expect(
      applyCondition(numbers, { operator: 'greaterThan', value: '20' }),
    ).toEqual(['1,000', '300', '300']);
    expect(
      applyCondition(numbers, {
        operator: 'between',
        value: '300',
        valueTo: '20',
      }),
    ).toEqual(['20', '300', '300']);
    // The two cells tied for second place both stay
    expect(applyCondition(numbers, { operator: 'top', value: '2' })).toEqual([
      '1,000',
      '300',
      '300',
    ]);
    expect(applyCondition(numbers, { operator: 'bottom', value: '1' })).toEqual(
      ['20'],
    );
    expect(
      applyCondition(numbers, { operator: 'aboveAverage', value: '' }),
    ).toEqual(['1,000']);
  });

  describe('dates', () => {
    beforeEach(() => {
      jest.useFakeTimers().setSystemTime(new Date(2026, 11, 28, 10, 0));
    });

    afterEach(() => {
      jest.useRealTimers();
    });

    const today = new Date(2026, 11, 28, 1, 0).toISOString();
    const lastWeek = new Date(2026, 11, 21, 23, 0).toISOString();
    const lastMonth = new Date(2026, 10, 30, 12, 0).toISOString();
    const dates = [today, lastWeek, lastMonth, ''];

    it('should filter by relative period and by day', () => {
      expect(applyCondition(dates, { operator: 'today', value: '' })).toEqual([
        today,
      ]);
      expect(
        applyCondition(dates, { operator: 'lastWeek', value: '' }),
      ).toEqual([lastWeek]);
      expect(
        applyCondition(dates, { operator: 'lastMonth', value: '' }),
      ).toEqual([lastMonth]);
      expect(
        applyCondition(dates, { operator: 'equals', value: '2026-12-21' }),
      ).toEqual([lastWeek]);
      expect(
        applyCondition(dates, { operator: 'lessThan', value: '2026-12-21' }),
      ).toEqual([lastMonth]);
    });

    it('should group timestamps of one day into one value', () => {
      const laterToday = new Date(2026, 11, 28, 9, 0).toISOString();
      const options = getOutreachFilterValueOptions([today, laterToday, '']);

      expect(options.map(({ value, count }) => [value, count])).toEqual([
        ['2026-12-28', 2],
        ['', 1],
      ]);
      expect(
        applyFilter([today, laterToday, lastWeek], {
          columnId: 'createdAt',
          kind: 'values',
          values: ['2026-12-28'],
        }),
      ).toEqual([today, laterToday]);
    });
  });

  it('should detect the type most filled cells have', () => {
    expect(detectOutreachColumnValueType(['10', '1,200', 'unknown', ''])).toBe(
      'number',
    );
    expect(
      detectOutreachColumnValueType(['2026-12-28T10:00:00.000Z', '']),
    ).toBe('date');
    expect(detectOutreachColumnValueType(['Pune', '7'])).toBe('text');
    expect(detectOutreachColumnValueType(['', ''])).toBe('text');
  });

  it('should support wildcards and literal punctuation in the search', () => {
    expect(
      createOutreachValueSearchMatcher('c*ware')('Cera Sanitaryware'),
    ).toBe(true);
    expect(createOutreachValueSearchMatcher('h?ndware')('Hindware')).toBe(true);
    expect(createOutreachValueSearchMatcher('(MNC)')('Acme (mnc)')).toBe(true);
    expect(createOutreachValueSearchMatcher('a.b*')('axb')).toBe(false);
  });

  it('should only accept a condition that has the values it needs', () => {
    expect(
      isOutreachConditionComplete({ operator: 'contains', value: ' ' }),
    ).toBe(false);
    expect(
      isOutreachConditionComplete({ operator: 'between', value: '1' }),
    ).toBe(false);
    expect(isOutreachConditionComplete({ operator: 'top', value: '0' })).toBe(
      false,
    );
    expect(isOutreachConditionComplete({ operator: 'today', value: '' })).toBe(
      true,
    );
  });
});
