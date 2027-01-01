import { type CandidateNode } from 'twenty-shared';

// create_candidate keeps who recommended them here
export const getReferrerName = (
  candidate: Pick<CandidateNode, 'otherFields'> | null | undefined,
): string => {
  const referredBy = candidate?.otherFields?.referred_by;

  return typeof referredBy === 'string' ? referredBy.trim() : '';
};
