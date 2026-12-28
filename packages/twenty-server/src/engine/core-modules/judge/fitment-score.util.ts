// How well a person or company fits the user's criteria.
//
// Each criterion is scored pass, fail or unknown. A must-have the evidence does
// not show leaves the person unknown at every stage: a CV without a salary says
// nothing about the salary.
//
// The stage, verdict and criterion shapes live in twenty-shared/arx so the
// project config parser and this scorer agree on one definition; the scoring
// itself is here because it is server-only.

import {
  type FitmentCriterion,
  type FitmentStage,
  type FitmentVerdict,
  isFitmentVerdict,
} from 'twenty-shared/arx';

export type { FitmentCriterion, FitmentStage, FitmentVerdict };

export { isFitmentVerdict };

export type FitmentResult = {
  // 0..1. Snapshot: share of the judged weight that passed. Later stages: share
  // of all weight that passed (unknown counts against the row).
  score: number;
  outcome: FitmentVerdict;
  failedMustHaves: string[];
  unknownKeys: string[];
};

const weightOf = (criterion: FitmentCriterion): number =>
  Number.isFinite(criterion.weight) && criterion.weight > 0
    ? criterion.weight
    : 1;

// A criterion may answer in its own words (same/related/different, exact/
// none). Map that answer onto the score's pass/fail/unknown.
export const toFitmentVerdict = (
  criterion: FitmentCriterion,
  answer: unknown,
): FitmentVerdict => {
  if (isFitmentVerdict(answer)) {
    return answer;
  }

  const value = typeof answer === 'boolean' ? String(answer) : answer;

  if (typeof value !== 'string') {
    return 'unknown';
  }

  if (criterion.passValues?.includes(value) === true) {
    return 'pass';
  }

  if (criterion.failValues?.includes(value) === true) {
    return 'fail';
  }

  return 'unknown';
};

export const scoreFitment = ({
  criteria,
  verdicts,
  stage,
}: {
  criteria: FitmentCriterion[];
  verdicts: Record<string, unknown>;
  stage: FitmentStage;
}): FitmentResult => {
  let passWeight = 0;
  let failWeight = 0;
  let unknownWeight = 0;
  const failedMustHaves: string[] = [];
  const unknownKeys: string[] = [];
  const unknownMustHaves: string[] = [];

  for (const criterion of criteria) {
    const weight = weightOf(criterion);
    // A verdict the model did not give is unknown, never a silent fail
    const verdict: FitmentVerdict = isFitmentVerdict(verdicts[criterion.key])
      ? (verdicts[criterion.key] as FitmentVerdict)
      : 'unknown';

    if (verdict === 'pass') {
      passWeight += weight;
    } else if (verdict === 'fail') {
      failWeight += weight;

      if (criterion.mustHave) {
        failedMustHaves.push(criterion.key);
      }
    } else {
      unknownWeight += weight;
      unknownKeys.push(criterion.key);

      if (criterion.mustHave) {
        unknownMustHaves.push(criterion.key);
      }
    }
  }

  const total = passWeight + failWeight + unknownWeight;
  const judged = passWeight + failWeight;
  const denominator = stage === 'snapshot' ? judged : total;
  const score = denominator > 0 ? passWeight / denominator : 0;
  // Only must-haves decide. A fact nobody has seen is a question to ask, not a
  // reason to reject; nice-to-haves move the score and never the outcome.
  const outcome: FitmentVerdict =
    failedMustHaves.length > 0
      ? 'fail'
      : judged === 0 || unknownMustHaves.length > 0
        ? 'unknown'
        : 'pass';

  return { score, outcome, failedMustHaves, unknownKeys };
};

export const describeFitment = (
  result: FitmentResult,
  criteria: FitmentCriterion[],
): string => {
  const percent = `${Math.round(result.score * 100)}%`;
  const label = (key: string): string =>
    criteria.find((criterion) => criterion.key === key)?.description ?? key;

  if (result.failedMustHaves.length > 0) {
    return `Fails a must-have: ${result.failedMustHaves.map(label).join('; ')} (${percent})`;
  }

  if (result.unknownKeys.length > 0) {
    return `Not shown: ${result.unknownKeys.map(label).join('; ')} (${percent})`;
  }

  return result.outcome === 'pass'
    ? `Meets the must-haves (${percent})`
    : `Too little data to judge (${percent})`;
};
