import { toFitmentPercent } from 'twenty-shared/arx';

import {
  type FitmentResult,
  type FitmentStage,
} from 'src/engine/core-modules/judge/fitment-score.util';

export const FITMENT_SCORE_KEY = 'fitmentScore';
export const FITMENT_OUTCOME_KEY = 'fitmentOutcome';
export const FITMENT_REASON_KEY = 'fitmentReason';
export const FITMENT_STAGE_KEY = 'fitmentStage';
export const FITMENT_SCORED_AT_KEY = 'fitmentScoredAt';
export const FITMENT_PREVIOUS_OUTCOME_KEY = 'fitmentPreviousOutcome';
// Which evidence produced the score: the sourcing profile, or the candidate's
// own screening answers. The shortlist says which one it ranked on.
export const FITMENT_BASIS_KEY = 'fitmentBasis';

// The one shape every fitment writer stamps on a row: snapshot, profile, CV,
// conversation and Naukri all read the same keys on the same 0..100 scale.
export const buildFitmentKeys = ({
  result,
  stage,
  reason,
  basis,
  previousOutcome,
  scoredAt = new Date().toISOString(),
}: {
  result: FitmentResult;
  stage: FitmentStage;
  reason: string;
  basis?: 'screening' | 'sourcing';
  previousOutcome?: FitmentResult['outcome'];
  scoredAt?: string;
}): Record<string, unknown> => ({
  [FITMENT_OUTCOME_KEY]: result.outcome,
  [FITMENT_SCORE_KEY]: toFitmentPercent(result.score),
  [FITMENT_REASON_KEY]: reason,
  [FITMENT_STAGE_KEY]: stage,
  [FITMENT_SCORED_AT_KEY]: scoredAt,
  ...(basis !== undefined && { [FITMENT_BASIS_KEY]: basis }),
  ...(previousOutcome !== undefined && {
    [FITMENT_PREVIOUS_OUTCOME_KEY]: previousOutcome,
  }),
});
