import {
  SOURCING_MIN_JUDGED_ROWS_TO_STOP,
  SOURCING_MIN_NEW_ROW_SHARE,
  SOURCING_MIN_PAGE_PRECISION,
  SOURCING_REFINE_PRECISION,
} from 'src/engine/core-modules/sourcing/constants/sourcing-advice.const';

export type SourcingAdviceNext =
  | 'continue'
  | 'refine'
  | 'broaden'
  | 'switch_source'
  | 'stop';

export type SourcingAdvice = { next: SourcingAdviceNext; why: string };

export type SourcingAdviceInput = {
  returned: number;
  newRows: number;
  judged: { pass: number; unknown: number; fail: number };
  exhausted: boolean;
  capped: boolean;
  // Null when the run has no target
  remainingToTarget: number | null;
};

// Share of decided rows that passed. Unknown is left out: on a snapshot it
// means "needs the profile", not "wrong person". Null when nothing was decided.
export const computeSourcingPrecision = (judged: {
  pass: number;
  fail: number;
}): number | null =>
  judged.pass + judged.fail === 0
    ? null
    : judged.pass / (judged.pass + judged.fail);

// What the agent should do after one query, from the query's own numbers.
// The rules are the stop rules every source shares.
export const buildSourcingAdvice = (
  input: SourcingAdviceInput,
): SourcingAdvice => {
  if (input.remainingToTarget === 0) {
    return { next: 'stop', why: 'The target is met.' };
  }

  if (input.returned === 0) {
    return {
      next: 'broaden',
      why: 'The query returned nothing. Loosen a filter or a keyword, or switch source.',
    };
  }

  const decided = input.judged.pass + input.judged.fail;
  const precision = computeSourcingPrecision(input.judged);

  if (
    precision !== null &&
    decided >= SOURCING_MIN_JUDGED_ROWS_TO_STOP &&
    precision < SOURCING_REFINE_PRECISION
  ) {
    return {
      next: 'refine',
      why: `Only ${Math.round(precision * 100)}% of judged rows fit. Tighten the query using the fail reasons before paging.`,
    };
  }

  if (
    input.returned >= SOURCING_MIN_JUDGED_ROWS_TO_STOP &&
    input.newRows / input.returned < SOURCING_MIN_NEW_ROW_SHARE
  ) {
    return {
      next: 'switch_source',
      why: 'Most rows were already on the tab. This query has run dry: change the query or the source.',
    };
  }

  if (input.capped) {
    return {
      next: 'refine',
      why: "The query matches more than this source can return. Slice it (by city, title or size) so each slice fits under the source's cap.",
    };
  }

  if (input.exhausted) {
    return {
      next: 'switch_source',
      why: 'The query has no more pages. Run a variant or another source.',
    };
  }

  if (
    precision !== null &&
    decided >= SOURCING_MIN_JUDGED_ROWS_TO_STOP &&
    precision < SOURCING_MIN_PAGE_PRECISION
  ) {
    return {
      next: 'refine',
      why: `${Math.round(precision * 100)}% of judged rows fit. Page on only if the fails share a fixable cause; otherwise refine.`,
    };
  }

  return {
    next: 'continue',
    why: 'The page fits and brought new rows. Fetch the next page.',
  };
};
