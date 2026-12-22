import { createHash } from 'crypto';

import { type FitmentCriterion } from 'src/engine/core-modules/judge/fitment-score.util';

const normalize = (description: string): string =>
  description
    .toLowerCase()
    .replace(/[^a-z0-9+]+/g, ' ')
    .trim();

// Which must-haves a verdict was given under. Order, case, punctuation and
// nice-to-haves do not count: only a changed must-have makes a verdict stale.
export const fingerprintCriteria = (criteria: FitmentCriterion[]): string =>
  createHash('sha1')
    .update(
      criteria
        .filter((criterion) => criterion.mustHave)
        .map((criterion) => normalize(criterion.description))
        .sort()
        .join('\n'),
    )
    .digest('hex')
    .slice(0, 12);

export const diffMustHaves = (
  before: FitmentCriterion[],
  after: FitmentCriterion[],
): { added: string[]; removed: string[] } => {
  const byText = (criteria: FitmentCriterion[]) =>
    new Map(
      criteria
        .filter((criterion) => criterion.mustHave)
        .map((criterion): [string, string] => [
          normalize(criterion.description),
          criterion.description.split('\n')[0],
        ]),
    );
  const old = byText(before);
  const next = byText(after);

  return {
    added: [...next].filter(([key]) => !old.has(key)).map(([, text]) => text),
    removed: [...old].filter(([key]) => !next.has(key)).map(([, text]) => text),
  };
};
