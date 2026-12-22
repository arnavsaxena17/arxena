import {
  FITMENT_OUTCOME_KEY,
  FITMENT_REASON_KEY,
  FITMENT_SCORE_KEY,
} from 'src/engine/core-modules/judge/fitment-keys.util';

const FITMENT_SUMMARY_KEYS = new Set([
  FITMENT_OUTCOME_KEY,
  FITMENT_SCORE_KEY,
  FITMENT_REASON_KEY,
]);

const VERDICT_VALUES = ['pass', 'fail', 'unknown'];

const asRecord = (value: unknown): Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};

// Runs before the marker existed left only the verdict enum behind
const isFitmentCriterionMeta = (key: string, meta: unknown): boolean => {
  const entry = asRecord(meta);

  if (entry.fitmentCriterion === true) {
    return true;
  }

  const enumValues = entry.enumValues;

  return (
    !FITMENT_SUMMARY_KEYS.has(key) &&
    entry.type === 'enum' &&
    Array.isArray(enumValues) &&
    enumValues.length === VERDICT_VALUES.length &&
    VERDICT_VALUES.every((value) => enumValues.includes(value))
  );
};

// A rubric's criteria are named afresh when the rubric changes (exp15Plus, then
// experience15Plus), so each re-score added columns and left the old verdicts
// beside the new score. A fitment write replaces the row's criterion set.
export const dropStaleFitmentCriteria = (
  current: Record<string, unknown>,
  incoming: Record<string, unknown>,
): Record<string, unknown> => {
  const incomingMeta = asRecord(incoming.aiColumns);
  const incomingCriteria = Object.keys(incomingMeta).filter(
    (key) => asRecord(incomingMeta[key]).fitmentCriterion === true,
  );

  if (incomingCriteria.length === 0) {
    return current;
  }

  const currentMeta = asRecord(current.aiColumns);
  const staleKeys = Object.keys(currentMeta).filter(
    (key) =>
      !incomingCriteria.includes(key) &&
      isFitmentCriterionMeta(key, currentMeta[key]),
  );

  if (staleKeys.length === 0) {
    return current;
  }

  const next = { ...current };
  const nextMeta = { ...currentMeta };

  for (const key of staleKeys) {
    delete next[key];
    delete nextMeta[key];
  }

  next.aiColumns = nextMeta;

  return next;
};
