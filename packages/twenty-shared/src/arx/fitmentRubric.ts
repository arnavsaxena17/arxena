// The fitment rubric a project scores candidates against, and the stages at
// which it is applied.
//
// The rubric is stored on project.outreachConfig.fitmentRubric so it outlives
// the sourcing ledger (a Redis cache with a 30-day TTL). A candidate can be in
// conversation for longer than that, and a re-score at the CV or conversation
// stage needs the same criteria that scored the snapshot.
//
// The scoring itself lives in the server (judge/fitment-score.util.ts); this
// module owns only the shape and the parse, so the shared config parser and the
// server judge agree on one definition.

// A snapshot holds only what a search previews; every later stage holds the
// full evidence (profile, CV, chat, client feedback), so unknown must-haves
// fail there.
export const FITMENT_STAGES = [
  'snapshot',
  'profile',
  'cv',
  'conversation',
  'client_feedback',
] as const;

export type FitmentStage = (typeof FITMENT_STAGES)[number];

export const FITMENT_VERDICTS = ['pass', 'fail', 'unknown'] as const;

export type FitmentVerdict = (typeof FITMENT_VERDICTS)[number];

export type FitmentCriterion = {
  key: string;
  description: string;
  mustHave: boolean;
  weight: number;
  // The answers the model may give. Omit for the plain pass/fail/unknown.
  values?: string[];
  // Which answers count as pass and fail. Any other answer is unknown.
  passValues?: string[];
  failValues?: string[];
};

export type FitmentRubric = {
  criteria: FitmentCriterion[];
  // 0..1. The minimum score for a row to count.
  threshold: number;
  updatedAt: string;
};

export const isFitmentStage = (value: unknown): value is FitmentStage =>
  typeof value === 'string' &&
  (FITMENT_STAGES as readonly string[]).includes(value);

export const isFitmentVerdict = (value: unknown): value is FitmentVerdict =>
  value === 'pass' || value === 'fail' || value === 'unknown';

// The score is stored 0..100 so the table, the sort and the shortlist all read
// one scale. Rows scored before that was settled carry 0..1; a value at or
// below 1 is a fraction, so it is scaled up. A genuine 0 or 1 out of 100 is
// indistinguishable from 0% or 100%, and both readings agree at those ends.
export const normalizeFitmentScore = (value: unknown): number | undefined => {
  const score =
    typeof value === 'number'
      ? value
      : typeof value === 'string' && value.trim() !== ''
        ? Number(value)
        : Number.NaN;

  if (!Number.isFinite(score)) {
    return undefined;
  }

  const percent = score > 0 && score <= 1 ? score * 100 : score;

  return Math.min(100, Math.max(0, Math.round(percent)));
};

// The stored form of a 0..1 result score
export const toFitmentPercent = (score: number): number =>
  Math.min(100, Math.max(0, Math.round(score * 100)));

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const readString = (value: unknown): string =>
  typeof value === 'string' ? value.trim() : '';

const readStringList = (value: unknown): string[] | undefined =>
  Array.isArray(value)
    ? value.map(readString).filter((item) => item.length > 0)
    : undefined;

const parseCriterion = (value: unknown): FitmentCriterion | null => {
  if (!isRecord(value)) {
    return null;
  }

  const key = readString(value.key);
  const description = readString(value.description);

  if (!key || !description) {
    return null;
  }

  const weight = Number(value.weight);
  const values = readStringList(value.values);
  const passValues = readStringList(value.passValues);
  const failValues = readStringList(value.failValues);

  return {
    key,
    description,
    mustHave: value.mustHave === true,
    weight: Number.isFinite(weight) && weight > 0 ? weight : 1,
    ...(values !== undefined && { values }),
    ...(passValues !== undefined && { passValues }),
    ...(failValues !== undefined && { failValues }),
  };
};

// A rubric with no criteria is not a rubric: the caller must not score against
// an empty one, or every row would fail.
export const parseFitmentRubric = (value: unknown): FitmentRubric | null => {
  if (!isRecord(value)) {
    return null;
  }

  const criteria = Array.isArray(value.criteria)
    ? value.criteria
        .map(parseCriterion)
        .filter(
          (criterion): criterion is FitmentCriterion => criterion !== null,
        )
    : [];

  if (criteria.length === 0) {
    return null;
  }

  const threshold = Number(value.threshold);

  return {
    criteria,
    threshold:
      Number.isFinite(threshold) && threshold > 0 && threshold <= 1
        ? threshold
        : 0.5,
    updatedAt: readString(value.updatedAt) || new Date(0).toISOString(),
  };
};
