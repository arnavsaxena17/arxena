import { toFitmentPercent } from 'twenty-shared/arx';

import {
  type FitmentResult,
  type FitmentStage,
} from 'src/engine/core-modules/judge/fitment-score.util';

export const FITMENT_SCORE_KEY = 'fitmentScore';
export const FITMENT_OUTCOME_KEY = 'fitmentOutcome';
export const FITMENT_REASON_KEY = 'fitmentReason';
export const FITMENT_STAGE_KEY = 'fitmentStage';
export const FITMENT_PREVIOUS_OUTCOME_KEY = 'fitmentPreviousOutcome';
// Fingerprint of the must-haves the verdict was given under
export const FITMENT_CRITERIA_KEY = 'fitmentCriteria';
// What the score is made of ("Role 4/5 · Industry 5/5 · Exp 22 yrs"). A pass
// or undecided row without it was scored before the hybrid ranking and is
// judged again.
export const FITMENT_BREAKDOWN_KEY = 'fitmentBreakdown';
// The model's 1-5 grades per scoring dimension, so a change to the weights or
// the structured ranges re-ranks without judging again
export const FITMENT_SUBSCORES_KEY = 'fitmentSubscores';

// The one shape every fitment writer stamps on a row: snapshot, profile, CV,
// conversation and Naukri all read the same keys on the same 0..100 scale.
export const buildFitmentKeys = ({
  result,
  stage,
  reason,
  previousOutcome,
  criteriaFingerprint,
  breakdown,
  subscores,
}: {
  result: FitmentResult;
  stage: FitmentStage;
  reason: string;
  previousOutcome?: FitmentResult['outcome'];
  criteriaFingerprint?: string;
  breakdown?: string;
  subscores?: Record<string, number>;
}): Record<string, unknown> => ({
  [FITMENT_OUTCOME_KEY]: result.outcome,
  [FITMENT_SCORE_KEY]: toFitmentPercent(result.score),
  [FITMENT_REASON_KEY]: reason,
  [FITMENT_STAGE_KEY]: stage,
  ...(previousOutcome !== undefined && {
    [FITMENT_PREVIOUS_OUTCOME_KEY]: previousOutcome,
  }),
  ...(criteriaFingerprint !== undefined && {
    [FITMENT_CRITERIA_KEY]: criteriaFingerprint,
  }),
  ...(breakdown !== undefined && { [FITMENT_BREAKDOWN_KEY]: breakdown }),
  ...(subscores !== undefined && { [FITMENT_SUBSCORES_KEY]: subscores }),
});
