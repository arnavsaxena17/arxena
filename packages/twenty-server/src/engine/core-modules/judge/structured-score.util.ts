import {
  type SourcingConstraint,
  type SourcingConstraintRange,
  type SourcingConstraintTiers,
} from 'twenty-shared/arx';

import { type FitmentVerdict } from 'src/engine/core-modules/judge/fitment-score.util';
import { type ScoringInputs } from 'src/engine/core-modules/judge/scoring-inputs.util';

// Constraints code can answer from the transformers' structured fields. The
// model is not asked them: given a range, code is exact, free and the same on
// every run, and the ranking can change without judging again.
const RANGE_FIELDS = [
  'experience_years',
  'salary',
  'notice_period',
  'last_active',
] as const;

type RangeField = (typeof RANGE_FIELDS)[number];

const isRangeField = (field: string): field is RangeField =>
  (RANGE_FIELDS as readonly string[]).includes(field);

// A missing value scores the middle: it neither lifts nor sinks a row
export const MISSING_VALUE_SCORE = 0.5;

const LABELS: Record<string, string> = {
  experience_years: 'Exp',
  salary: 'Pay',
  notice_period: 'Notice',
  last_active: 'Active',
  location: 'Location',
};

const UNITS: Record<RangeField, string> = {
  experience_years: 'yrs',
  salary: 'L',
  notice_period: 'd notice',
  last_active: 'd since active',
};

export const isCodeScoredConstraint = (
  constraint: Pick<SourcingConstraint, 'field' | 'range' | 'tiers'>,
): boolean =>
  (isRangeField(constraint.field) && constraint.range !== undefined) ||
  (constraint.field === 'location' && constraint.tiers !== undefined);

const valueOf = (
  field: RangeField,
  inputs: ScoringInputs,
): number | undefined =>
  field === 'experience_years'
    ? inputs.experienceYears
    : field === 'salary'
      ? inputs.currentPayLakh
      : field === 'notice_period'
        ? inputs.noticeDays
        : inputs.lastActiveDays;

const clamp01 = (value: number): number => Math.min(1, Math.max(0, value));

// Full marks inside idealMin..idealMax; falling to half at min or max; a value
// past min or max scores 0.1. Any bound may be missing.
export const scoreRange = (
  value: number,
  range: SourcingConstraintRange,
): number => {
  const { min, max, idealMin, idealMax } = range;

  if (
    (min !== undefined && value < min) ||
    (max !== undefined && value > max)
  ) {
    return 0.1;
  }

  if (idealMin !== undefined && value < idealMin) {
    return min !== undefined && idealMin > min
      ? clamp01(0.5 + (0.5 * (value - min)) / (idealMin - min))
      : 0.5;
  }

  if (idealMax !== undefined && value > idealMax) {
    return max !== undefined && max > idealMax
      ? clamp01(1 - (0.5 * (value - idealMax)) / (max - idealMax))
      : 0.5;
  }

  return 1;
};

// Days since last seen to a score, in the steps Naukri's "Active in" offers:
// the more recent, the likelier a switch and the truer the profile
const FRESHNESS_STEPS: Array<[maxDays: number, score: number]> = [
  [7, 1],
  [15, 0.9],
  [30, 0.8],
  [90, 0.6],
  [180, 0.4],
  [365, 0.25],
  [1095, 0.1],
];

export const scoreFreshness = (days: number): number =>
  FRESHNESS_STEPS.find(([maxDays]) => days <= maxDays)?.[1] ?? 0.05;

// last_active with no range is the default freshness part: scored in steps
const isFreshnessConstraint = (
  constraint: Pick<SourcingConstraint, 'field' | 'range'>,
): boolean =>
  constraint.field === 'last_active' && constraint.range === undefined;

const matchesAny = (places: string[], terms: string[]): boolean =>
  places.some((place) => {
    const lower = place.toLowerCase();

    return terms.some(
      (term) => term !== '' && (lower.includes(term) || term.includes(lower)),
    );
  });

// Where they are now counts fully; a place they would move to counts a little
// less, because a move still has to happen
export const scoreTiers = (
  tiers: SourcingConstraintTiers,
  inputs: ScoringInputs,
): number | undefined => {
  if (inputs.locations.length === 0 && inputs.preferredLocations.length === 0) {
    return undefined;
  }

  if (matchesAny(inputs.locations, tiers.direct)) {
    return 1;
  }

  if (matchesAny(inputs.preferredLocations, tiers.direct)) {
    return 0.8;
  }

  if (
    matchesAny(inputs.locations, tiers.adjacent) ||
    matchesAny(inputs.preferredLocations, tiers.adjacent)
  ) {
    return 0.6;
  }

  if (matchesAny(inputs.locations, tiers.notRelevant)) {
    return 0.1;
  }

  return 0.3;
};

// One structured value scored 0..1, or undefined when the row does not hold it
export const scoreConstraint = (
  constraint: Pick<SourcingConstraint, 'field' | 'range' | 'tiers'>,
  inputs: ScoringInputs,
): number | undefined => {
  if (isFreshnessConstraint(constraint)) {
    return inputs.lastActiveDays === undefined
      ? undefined
      : scoreFreshness(inputs.lastActiveDays);
  }

  if (isRangeField(constraint.field) && constraint.range !== undefined) {
    const value = valueOf(constraint.field, inputs);

    return value === undefined
      ? undefined
      : scoreRange(value, constraint.range);
  }

  if (constraint.field === 'location' && constraint.tiers !== undefined) {
    return scoreTiers(constraint.tiers, inputs);
  }

  return undefined;
};

// A hard structured constraint: pass inside min..max, fail outside, unknown
// when the row does not hold the value. Only the hard limits decide; the ideal
// band only ranks.
export const gateConstraint = (
  constraint: Pick<SourcingConstraint, 'field' | 'range' | 'tiers'>,
  inputs: ScoringInputs,
): FitmentVerdict => {
  if (isRangeField(constraint.field) && constraint.range !== undefined) {
    const value = valueOf(constraint.field, inputs);
    const { min, max } = constraint.range;

    if (value === undefined) {
      return 'unknown';
    }

    return (min !== undefined && value < min) ||
      (max !== undefined && value > max)
      ? 'fail'
      : 'pass';
  }

  if (constraint.field === 'location' && constraint.tiers !== undefined) {
    const score = scoreTiers(constraint.tiers, inputs);

    return score === undefined
      ? 'unknown'
      : score >= 0.6
        ? 'pass'
        : score <= 0.1
          ? 'fail'
          : 'unknown';
  }

  return 'unknown';
};

export type StructuredPart = {
  key: string;
  label: string;
  weight: number;
  value: number;
  missing: boolean;
  note: string;
};

const describeValue = (
  constraint: Pick<SourcingConstraint, 'field'>,
  inputs: ScoringInputs,
): string => {
  if (isRangeField(constraint.field)) {
    const value = valueOf(constraint.field, inputs);

    return value === undefined
      ? ''
      : `${Number(value.toFixed(1))} ${UNITS[constraint.field]}`;
  }

  return inputs.locations[0] ?? '';
};

// The structured soft constraints of a row, each scored 0..1
export const scoreStructuredParts = (
  constraints: Array<{
    key: string;
    constraint: Pick<SourcingConstraint, 'field' | 'range' | 'tiers'>;
    weight: number;
  }>,
  inputs: ScoringInputs,
): StructuredPart[] =>
  constraints
    .filter(
      ({ constraint }) =>
        isCodeScoredConstraint(constraint) || isFreshnessConstraint(constraint),
    )
    .map(({ key, constraint, weight }) => {
      const score = scoreConstraint(constraint, inputs);

      return {
        key,
        label: LABELS[constraint.field] ?? constraint.field,
        weight,
        value: score ?? MISSING_VALUE_SCORE,
        missing: score === undefined,
        note: describeValue(constraint, inputs),
      };
    });
