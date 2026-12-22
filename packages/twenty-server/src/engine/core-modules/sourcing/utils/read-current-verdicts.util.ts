import {
  FITMENT_CRITERIA_KEY,
  FITMENT_BREAKDOWN_KEY,
  FITMENT_OUTCOME_KEY,
  FITMENT_REASON_KEY,
  FITMENT_SCORE_KEY,
  FITMENT_STAGE_KEY,
} from 'src/engine/core-modules/judge/fitment-keys.util';
import { getFitmentThreshold } from 'src/engine/core-modules/judge/fitment-threshold.util';
import { type JudgementOutcome } from 'src/engine/core-modules/judge/judge.service';
import { type OutreachEphemeralPerson } from 'src/engine/core-modules/outreach-command/services/outreach-people-cache.service';

// The verdicts on the tab that still answer the question being asked: same
// criteria, and evidence at least as full as the row just read. A row scored
// before the hybrid ranking is judged again.
export const readCurrentVerdicts = ({
  people,
  criteriaFingerprint,
  stage,
}: {
  people: OutreachEphemeralPerson[];
  criteriaFingerprint: string | undefined;
  stage: 'snapshot' | 'profile';
}): Map<string, JudgementOutcome> => {
  const verdicts = new Map<string, JudgementOutcome>();

  if (criteriaFingerprint === undefined) {
    return verdicts;
  }

  for (const { id, otherFields = {} } of people) {
    const outcome = otherFields[FITMENT_OUTCOME_KEY];
    const isCurrent =
      otherFields[FITMENT_CRITERIA_KEY] === criteriaFingerprint &&
      (outcome === 'fail' ||
        otherFields[FITMENT_BREAKDOWN_KEY] !== undefined) &&
      (stage === 'snapshot' || otherFields[FITMENT_STAGE_KEY] !== 'snapshot');

    if (
      !isCurrent ||
      (outcome !== 'pass' && outcome !== 'unknown' && outcome !== 'fail')
    ) {
      continue;
    }

    const flags = (
      otherFields.sourcingRejectedBy as { flags?: string[] } | undefined
    )?.flags;

    verdicts.set(id, {
      outcome,
      score: Number(otherFields[FITMENT_SCORE_KEY] ?? 0) / 100,
      threshold: getFitmentThreshold(),
      failedMustHaves: outcome === 'fail' ? (flags ?? []) : [],
      unknownKeys: [],
      verdicts: {},
      reason: String(otherFields[FITMENT_REASON_KEY] ?? ''),
    });
  }

  return verdicts;
};
