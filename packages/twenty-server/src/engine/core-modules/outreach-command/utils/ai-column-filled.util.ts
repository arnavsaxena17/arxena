import { FITMENT_OUTCOME_KEY } from 'src/engine/core-modules/judge/fitment-keys.util';
import { type OutreachTabRow } from 'src/engine/core-modules/outreach-command/services/outreach-tab.service';

const aiColumnStatus = (row: OutreachTabRow, key: string): unknown => {
  const meta = row.otherFields.aiColumns;
  const entry =
    typeof meta === 'object' && meta !== null
      ? (meta as Record<string, unknown>)[key]
      : undefined;

  return typeof entry === 'object' && entry !== null
    ? (entry as Record<string, unknown>).status
    : undefined;
};

// Tried before without an answer
export const isAiColumnFailed = (
  row: OutreachTabRow,
  columnKeys: string[],
): boolean => columnKeys.some((key) => aiColumnStatus(row, key) === 'failed');

// A row is filled when every column key is answered ("ok") or already has a
// value. "ok" with an empty value means "no credible answer": already done.
export const isAiColumnFilled = (
  row: OutreachTabRow,
  columnKeys: string[],
): boolean =>
  columnKeys.every(
    (key) =>
      aiColumnStatus(row, key) === 'ok' ||
      (row.otherFields[key] !== undefined && row.otherFields[key] !== null),
  );

// rowScope "passed": the people whose current verdict is a pass
export const isPassedRow = (row: OutreachTabRow): boolean =>
  row.otherFields[FITMENT_OUTCOME_KEY] === 'pass';

export const NO_PASSED_ROWS_MESSAGE =
  'No row in this selection has passed yet (fitmentOutcome "pass"). Judge the people first, or choose another scope.';
