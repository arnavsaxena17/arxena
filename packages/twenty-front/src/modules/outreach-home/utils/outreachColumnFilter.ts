import {
  startOfDay,
  startOfMonth,
  startOfWeek,
  startOfYear,
  subDays,
  subMonths,
  subWeeks,
  subYears,
} from 'date-fns';

export type OutreachColumnValueType = 'text' | 'number' | 'date';

export type OutreachFilterOperator =
  | 'contains'
  | 'notContains'
  | 'equals'
  | 'notEquals'
  | 'beginsWith'
  | 'endsWith'
  | 'empty'
  | 'notEmpty'
  | 'greaterThan'
  | 'greaterThanOrEqual'
  | 'lessThan'
  | 'lessThanOrEqual'
  | 'between'
  | 'top'
  | 'bottom'
  | 'aboveAverage'
  | 'belowAverage'
  | 'today'
  | 'yesterday'
  | 'last7Days'
  | 'last30Days'
  | 'thisWeek'
  | 'lastWeek'
  | 'thisMonth'
  | 'lastMonth'
  | 'thisYear'
  | 'lastYear';

export type OutreachFilterCondition = {
  operator: OutreachFilterOperator;
  value: string;
  // Upper bound for 'between' (inclusive); value is the lower bound
  valueTo?: string;
};

export type OutreachColumnFilter =
  | {
      columnId: string;
      kind: 'values';
      values: string[];
    }
  | ({
      columnId: string;
      kind: 'condition';
      // Joins the optional second condition to the first one
      join?: 'and' | 'or';
      secondCondition?: OutreachFilterCondition;
    } & OutreachFilterCondition);

type CellTextMatcher = (cellText: string) => boolean;

const ISO_DATE_PATTERN = /^\d{4}-\d{2}-\d{2}(?:[T ]\d{2}:\d{2}.*)?$/;
const ISO_DAY_LENGTH = 10;

const OPERATORS_WITHOUT_VALUE: ReadonlySet<OutreachFilterOperator> = new Set([
  'empty',
  'notEmpty',
  'aboveAverage',
  'belowAverage',
  'today',
  'yesterday',
  'last7Days',
  'last30Days',
  'thisWeek',
  'lastWeek',
  'thisMonth',
  'lastMonth',
  'thisYear',
  'lastYear',
]);

export const isOutreachOperatorWithoutValue = (
  operator: OutreachFilterOperator,
): boolean => OPERATORS_WITHOUT_VALUE.has(operator);

export const isOutreachConditionComplete = ({
  operator,
  value,
  valueTo,
}: OutreachFilterCondition): boolean => {
  if (isOutreachOperatorWithoutValue(operator)) {
    return true;
  }

  if (operator === 'top' || operator === 'bottom') {
    return Number.isInteger(Number(value)) && Number(value) > 0;
  }

  return (
    value.trim() !== '' &&
    (operator !== 'between' || (valueTo ?? '').trim() !== '')
  );
};

const parseNumber = (text: string): number | null => {
  const normalized = text.trim().replace(/,/g, '');
  const parsed = Number(normalized);

  return normalized !== '' && Number.isFinite(parsed) ? parsed : null;
};

const toLocalDay = (date: Date): string =>
  [
    String(date.getFullYear()).padStart(4, '0'),
    String(date.getMonth() + 1).padStart(2, '0'),
    String(date.getDate()).padStart(2, '0'),
  ].join('-');

const parseDay = (text: string): string | null => {
  const trimmed = text.trim();

  if (!ISO_DATE_PATTERN.test(trimmed)) {
    return null;
  }

  const date = new Date(trimmed);

  if (Number.isNaN(date.getTime())) {
    return null;
  }

  // A bare date has no time zone; going through Date could move it by a day
  return trimmed.length === ISO_DAY_LENGTH ? trimmed : toLocalDay(date);
};

// What the values list offers for a cell. Timestamps group by day, because
// every one of them would otherwise be its own entry.
export const toOutreachFilterValue = (cellText: string): string =>
  parseDay(cellText) ?? cellText;

// Like Excel, a mixed column is treated as whichever type most cells have
export const detectOutreachColumnValueType = (
  cellTexts: string[],
): OutreachColumnValueType => {
  const filledTexts = cellTexts.filter((cellText) => cellText !== '');
  const majority = filledTexts.length / 2;

  if (
    filledTexts.filter((cellText) => parseNumber(cellText) !== null).length >
    majority
  ) {
    return 'number';
  }

  return filledTexts.filter((cellText) => parseDay(cellText) !== null).length >
    majority
    ? 'date'
    : 'text';
};

// null when the two are not both numbers or both dates
const compareTexts = (left: string, right: string): number | null => {
  const leftNumber = parseNumber(left);
  const rightNumber = parseNumber(right);

  if (leftNumber !== null && rightNumber !== null) {
    return leftNumber - rightNumber;
  }

  const leftDay = parseDay(left);
  const rightDay = parseDay(right);

  if (leftDay === null || rightDay === null) {
    return null;
  }

  return leftDay === rightDay ? 0 : leftDay < rightDay ? -1 : 1;
};

const createComparisonMatcher =
  (value: string, isMatch: (comparison: number) => boolean): CellTextMatcher =>
  (cellText) => {
    const comparison = compareTexts(cellText, value);

    return comparison !== null && isMatch(comparison);
  };

const createNumberMatcher =
  (isMatch: (cellNumber: number) => boolean): CellTextMatcher =>
  (cellText) => {
    const cellNumber = parseNumber(cellText);

    return cellNumber !== null && isMatch(cellNumber);
  };

// Both ends are inclusive
const createDayRangeMatcher = (from: Date, to: Date): CellTextMatcher => {
  const fromDay = toLocalDay(from);
  const toDay = toLocalDay(to);

  return (cellText) => {
    const cellDay = parseDay(cellText);

    return cellDay !== null && cellDay >= fromDay && cellDay <= toDay;
  };
};

const createConditionMatcher = (
  { operator, value, valueTo = '' }: OutreachFilterCondition,
  columnCellTexts: string[],
): CellTextMatcher => {
  const needle = value.trim().toLowerCase();
  const today = startOfDay(new Date());

  const isEqual: CellTextMatcher = (cellText) => {
    const comparison = compareTexts(cellText, value);

    return comparison === null
      ? cellText.trim().toLowerCase() === needle
      : comparison === 0;
  };

  const readColumnNumbers = () =>
    columnCellTexts
      .map(parseNumber)
      .filter((cellNumber) => cellNumber !== null);

  switch (operator) {
    case 'contains':
      return (cellText) => cellText.toLowerCase().includes(needle);
    case 'notContains':
      return (cellText) => !cellText.toLowerCase().includes(needle);
    case 'beginsWith':
      return (cellText) => cellText.trim().toLowerCase().startsWith(needle);
    case 'endsWith':
      return (cellText) => cellText.trim().toLowerCase().endsWith(needle);
    case 'equals':
      return isEqual;
    case 'notEquals':
      return (cellText) => !isEqual(cellText);
    case 'empty':
      return (cellText) => cellText === '';
    case 'notEmpty':
      return (cellText) => cellText !== '';
    case 'greaterThan':
      return createComparisonMatcher(value, (comparison) => comparison > 0);
    case 'greaterThanOrEqual':
      return createComparisonMatcher(value, (comparison) => comparison >= 0);
    case 'lessThan':
      return createComparisonMatcher(value, (comparison) => comparison < 0);
    case 'lessThanOrEqual':
      return createComparisonMatcher(value, (comparison) => comparison <= 0);
    case 'between': {
      const isReversed = (compareTexts(value, valueTo) ?? 0) > 0;
      const lowerBound = isReversed ? valueTo : value;
      const upperBound = isReversed ? value : valueTo;

      return (cellText) => {
        const toLower = compareTexts(cellText, lowerBound);
        const toUpper = compareTexts(cellText, upperBound);

        return (
          toLower !== null && toUpper !== null && toLower >= 0 && toUpper <= 0
        );
      };
    }
    case 'top':
    case 'bottom': {
      const isTop = operator === 'top';
      const columnNumbers = readColumnNumbers().sort((left, right) =>
        isTop ? right - left : left - right,
      );
      // Cells tied with the last one all stay, as in Excel
      const threshold =
        columnNumbers[Math.min(Number(value), columnNumbers.length) - 1];

      return createNumberMatcher((cellNumber) =>
        isTop ? cellNumber >= threshold : cellNumber <= threshold,
      );
    }
    case 'aboveAverage':
    case 'belowAverage': {
      const columnNumbers = readColumnNumbers();
      const average =
        columnNumbers.reduce((total, cellNumber) => total + cellNumber, 0) /
        columnNumbers.length;

      return createNumberMatcher((cellNumber) =>
        operator === 'aboveAverage'
          ? cellNumber > average
          : cellNumber < average,
      );
    }
    case 'today':
      return createDayRangeMatcher(today, today);
    case 'yesterday':
      return createDayRangeMatcher(subDays(today, 1), subDays(today, 1));
    case 'last7Days':
      return createDayRangeMatcher(subDays(today, 6), today);
    case 'last30Days':
      return createDayRangeMatcher(subDays(today, 29), today);
    case 'thisWeek':
      return createDayRangeMatcher(startOfWeek(today), today);
    case 'lastWeek':
      return createDayRangeMatcher(
        startOfWeek(subWeeks(today, 1)),
        subDays(startOfWeek(today), 1),
      );
    case 'thisMonth':
      return createDayRangeMatcher(startOfMonth(today), today);
    case 'lastMonth':
      return createDayRangeMatcher(
        startOfMonth(subMonths(today, 1)),
        subDays(startOfMonth(today), 1),
      );
    case 'thisYear':
      return createDayRangeMatcher(startOfYear(today), today);
    case 'lastYear':
      return createDayRangeMatcher(
        startOfYear(subYears(today, 1)),
        subDays(startOfYear(today), 1),
      );
    default:
      return () => true;
  }
};

// columnCellTexts is the whole column; top/bottom and average rank against it
export const createOutreachFilterMatcher = (
  filter: OutreachColumnFilter,
  columnCellTexts: string[],
): CellTextMatcher => {
  if (filter.kind === 'values') {
    const values = new Set(filter.values);

    return (cellText) =>
      values.has(cellText) || values.has(toOutreachFilterValue(cellText));
  }

  const matchesFirst = createConditionMatcher(filter, columnCellTexts);

  if (!filter.secondCondition) {
    return matchesFirst;
  }

  const matchesSecond = createConditionMatcher(
    filter.secondCondition,
    columnCellTexts,
  );

  return filter.join === 'or'
    ? (cellText) => matchesFirst(cellText) || matchesSecond(cellText)
    : (cellText) => matchesFirst(cellText) && matchesSecond(cellText);
};

// Plain text finds a substring; * and ? are wildcards, as in Excel's search box
export const createOutreachValueSearchMatcher = (
  searchText: string,
): CellTextMatcher => {
  const needle = searchText.trim().toLowerCase();

  if (!/[*?]/.test(needle)) {
    return (text) => text.toLowerCase().includes(needle);
  }

  const pattern = new RegExp(
    needle
      .replace(/[.+^${}()|[\]\\]/g, '\\$&')
      .replace(/\*+/g, '.*')
      .replace(/\?/g, '.'),
    's',
  );

  return (text) => pattern.test(text.toLowerCase());
};

export type OutreachFilterValueOption = {
  value: string;
  label: string;
  count: number;
};

const valueCollator = new Intl.Collator(undefined, {
  numeric: true,
  sensitivity: 'base',
});

const formatDayLabel = (day: string): string =>
  new Date(`${day}T00:00:00`).toLocaleDateString(undefined, {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  });

export const getOutreachFilterValueOptions = (
  cellTexts: string[],
): OutreachFilterValueOption[] => {
  const countByValue = new Map<string, number>();

  for (const cellText of cellTexts) {
    const value = toOutreachFilterValue(cellText);

    countByValue.set(value, (countByValue.get(value) ?? 0) + 1);
  }

  return [...countByValue]
    .map(([value, count]) => ({
      value,
      count,
      label:
        value === ''
          ? '(Blanks)'
          : parseDay(value) !== null
            ? formatDayLabel(value)
            : value,
    }))
    .sort((left, right) => {
      // Blanks go last, as in Excel
      if (left.value === '' || right.value === '') {
        return left.value === '' ? 1 : -1;
      }

      return valueCollator.compare(left.value, right.value);
    });
};
