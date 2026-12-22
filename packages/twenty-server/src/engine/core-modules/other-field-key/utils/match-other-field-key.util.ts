import {
  toCanonicalOtherFieldsKey,
  toOtherFieldsKeyFingerprint,
  toOtherFieldsKeyTokens,
} from 'twenty-shared/utils';

import { type OtherFieldKeyResolution } from 'src/engine/core-modules/other-field-key/types/other-field-key.types';

export type OtherFieldKeyRegistryEntry = {
  key: string;
  label: string | null;
  description: string | null;
  type: string | null;
  aliases: string[];
};

export type OtherFieldKeyIndex = {
  byKey: Map<string, OtherFieldKeyRegistryEntry>;
  byFingerprint: Map<string, OtherFieldKeyRegistryEntry>;
};

// Fitment score, outcome, reason... are written by code under fixed names;
// only the per-criterion verdict keys are worded by the agent
const CODE_OWNED_KEY_PATTERN = /^fitment[A-Z]/;

export const isCodeOwnedOtherFieldKey = (key: string): boolean =>
  CODE_OWNED_KEY_PATTERN.test(toCanonicalOtherFieldsKey(key));

export const addToOtherFieldKeyIndex = (
  index: OtherFieldKeyIndex,
  entry: OtherFieldKeyRegistryEntry,
): void => {
  for (const spelling of [entry.key, ...entry.aliases]) {
    const canonical = toCanonicalOtherFieldsKey(spelling);

    if (!index.byKey.has(canonical)) {
      index.byKey.set(canonical, entry);
    }

    const fingerprint = toOtherFieldsKeyFingerprint(spelling);

    if (fingerprint.length > 0 && !index.byFingerprint.has(fingerprint)) {
      index.byFingerprint.set(fingerprint, entry);
    }
  }
};

export const buildOtherFieldKeyIndex = (
  entries: OtherFieldKeyRegistryEntry[],
): OtherFieldKeyIndex => {
  const index: OtherFieldKeyIndex = {
    byKey: new Map(),
    byFingerprint: new Map(),
  };

  for (const entry of entries) {
    addToOtherFieldKeyIndex(index, entry);
  }

  return index;
};

const NUMERIC_TYPES = new Set(['number', 'integer']);

// A yes/no column and a free-text one under similar names are not the same
// column: reusing would mix answer shapes in one cell
export const areOtherFieldKeyTypesCompatible = (
  left: string | null | undefined,
  right: string | null | undefined,
): boolean =>
  !left ||
  !right ||
  left === right ||
  (NUMERIC_TYPES.has(left) && NUMERIC_TYPES.has(right));

export const matchOtherFieldKeyDeterministically = (
  proposal: { key: string; type?: string },
  index: OtherFieldKeyIndex,
): Pick<OtherFieldKeyResolution, 'key' | 'matchedBy'> | null => {
  const canonical = toCanonicalOtherFieldsKey(proposal.key);
  const byKey = index.byKey.get(canonical);

  if (byKey && areOtherFieldKeyTypesCompatible(byKey.type, proposal.type)) {
    return {
      key: byKey.key,
      matchedBy: byKey.key === canonical ? 'exact' : 'alias',
    };
  }

  const byFingerprint = index.byFingerprint.get(
    toOtherFieldsKeyFingerprint(proposal.key),
  );

  if (
    byFingerprint &&
    areOtherFieldKeyTypesCompatible(byFingerprint.type, proposal.type)
  ) {
    return { key: byFingerprint.key, matchedBy: 'fingerprint' };
  }

  return null;
};

// The entries the model is shown for one proposal: all of them when the
// registry is small, else the ones sharing a word with the proposal
export const shortlistOtherFieldKeyCandidates = (
  proposalKeys: string[],
  entries: OtherFieldKeyRegistryEntry[],
  limit = 60,
): OtherFieldKeyRegistryEntry[] => {
  if (entries.length <= limit) {
    return entries;
  }

  const proposalTokens = new Set(
    proposalKeys.flatMap((key) => toOtherFieldsKeyTokens(key)),
  );

  return entries
    .map((entry) => ({
      entry,
      overlap: [entry.key, ...entry.aliases]
        .flatMap((spelling) => toOtherFieldsKeyTokens(spelling))
        .filter((token) => proposalTokens.has(token)).length,
    }))
    .filter(({ overlap }) => overlap > 0)
    .sort((left, right) => right.overlap - left.overlap)
    .slice(0, limit)
    .map(({ entry }) => entry);
};
