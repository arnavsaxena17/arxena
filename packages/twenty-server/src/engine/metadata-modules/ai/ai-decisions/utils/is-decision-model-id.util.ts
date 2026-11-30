import { DECISION_MODEL_ALIASES } from 'src/engine/metadata-modules/ai/ai-decisions/constants/decisions.const';

// True for the `decisions` pseudo id, its legacy jev aliases, and any
// `decisions/<slug>` or `openrouter/<slug>` form that names a decision model.
export const isDecisionModelId = (
  modelId: string | null | undefined,
): boolean => {
  if (!modelId) {
    return false;
  }

  const normalizedModelId = modelId.trim().toLowerCase();

  return DECISION_MODEL_ALIASES.some(
    (alias) =>
      normalizedModelId === alias.toLowerCase() ||
      normalizedModelId.endsWith(`/${alias.toLowerCase()}`),
  );
};
