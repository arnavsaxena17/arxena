import { isDefined } from 'twenty-shared/utils';

type SortValue = string | number | null | undefined;

export type OutreachSortLevel = {
  columnId: string;
  direction: 'asc' | 'desc';
};

type SortableColumn<TRow> = {
  id: string;
  sortValue?: (row: TRow) => SortValue;
};

const sortCollator = new Intl.Collator(undefined, {
  numeric: true,
  sensitivity: 'base',
});

const isEmptySortValue = (value: SortValue): value is null | undefined | '' =>
  !isDefined(value) || value === '';

const compareSortValues = (
  left: SortValue,
  right: SortValue,
  direction: OutreachSortLevel['direction'],
): number => {
  // Empty values always sink to the bottom regardless of direction
  if (isEmptySortValue(left) || isEmptySortValue(right)) {
    return Number(isEmptySortValue(left)) - Number(isEmptySortValue(right));
  }

  const comparison =
    typeof left === 'number' && typeof right === 'number'
      ? left - right
      : sortCollator.compare(String(left), String(right));

  return direction === 'asc' ? comparison : -comparison;
};

// The first level decides; each next one only breaks ties left by the others
export const sortOutreachRows = <TRow>(
  rows: TRow[],
  columns: SortableColumn<TRow>[],
  sortLevels: OutreachSortLevel[],
): TRow[] => {
  const resolvedLevels = sortLevels.flatMap(({ columnId, direction }) => {
    const sortValue = columns.find(
      (column) => column.id === columnId,
    )?.sortValue;

    return isDefined(sortValue) ? [{ sortValue, direction }] : [];
  });

  if (resolvedLevels.length === 0) {
    return rows;
  }

  return [...rows].sort((leftRow, rightRow) => {
    for (const { sortValue, direction } of resolvedLevels) {
      const comparison = compareSortValues(
        sortValue(leftRow),
        sortValue(rightRow),
        direction,
      );

      if (comparison !== 0) {
        return comparison;
      }
    }

    return 0;
  });
};

// Replaces the sort, or adds the column as the last level when keepOthers is
// set. A column that is already a level keeps its place and only turns around.
export const applyOutreachSortLevel = (
  sortLevels: OutreachSortLevel[],
  nextLevel: OutreachSortLevel,
  { keepOthers }: { keepOthers: boolean },
): OutreachSortLevel[] => {
  if (!keepOthers) {
    return [nextLevel];
  }

  return sortLevels.some((level) => level.columnId === nextLevel.columnId)
    ? sortLevels.map((level) =>
        level.columnId === nextLevel.columnId ? nextLevel : level,
      )
    : [...sortLevels, nextLevel];
};
