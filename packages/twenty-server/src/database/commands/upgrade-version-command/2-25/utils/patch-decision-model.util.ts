// Stored model ids that used to mean "the decision model". They are rewritten
// to the `decisions` pseudo id so the stored value stops naming a vendor.
const LEGACY_DECISION_MODEL_IDS = new Set([
  'jev',
  'typesafe-ai/jev',
  'typesafe/jev',
  'typesafe/jev-latest',
  'typesafe/jev-1.13',
  'typesafe/jev-1.14',
]);

const DECISION_MODEL_ID = 'decisions';

const isLegacyDecisionModelId = (value: unknown): boolean =>
  typeof value === 'string' &&
  LEGACY_DECISION_MODEL_IDS.has(value.trim().toLowerCase());

type WorkflowStepSettings = {
  input?: {
    selectedModel?: unknown;
  };
};

// AI filtering steps store the model under settings.input.selectedModel.
export const patchDecisionModelOnSteps = (
  steps: unknown,
): { next: unknown; changed: boolean } => {
  if (!Array.isArray(steps)) {
    return { next: steps, changed: false };
  }

  let changed = false;

  const next = steps.map((step) => {
    if (step === null || typeof step !== 'object' || Array.isArray(step)) {
      return step;
    }

    const settings = (step as { settings?: WorkflowStepSettings }).settings;
    const selectedModel = settings?.input?.selectedModel;

    if (!isLegacyDecisionModelId(selectedModel)) {
      return step;
    }

    changed = true;

    return {
      ...step,
      settings: {
        ...settings,
        input: {
          ...settings?.input,
          selectedModel: DECISION_MODEL_ID,
        },
      },
    };
  });

  return { next, changed };
};

// AI columns record the model that filled them under
// otherFields.aiColumns.<key>.model.
export const patchDecisionModelOnAiColumns = (
  otherFields: unknown,
): { next: unknown; changed: boolean } => {
  if (
    otherFields === null ||
    typeof otherFields !== 'object' ||
    Array.isArray(otherFields)
  ) {
    return { next: otherFields, changed: false };
  }

  const record = otherFields as Record<string, unknown>;
  const aiColumns = record.aiColumns;

  if (
    aiColumns === null ||
    typeof aiColumns !== 'object' ||
    Array.isArray(aiColumns)
  ) {
    return { next: otherFields, changed: false };
  }

  let changed = false;

  const nextAiColumns = Object.fromEntries(
    Object.entries(aiColumns as Record<string, unknown>).map(
      ([key, entry]) => {
        if (
          entry === null ||
          typeof entry !== 'object' ||
          Array.isArray(entry)
        ) {
          return [key, entry];
        }

        const column = entry as Record<string, unknown>;

        if (!isLegacyDecisionModelId(column.model)) {
          return [key, entry];
        }

        changed = true;

        return [key, { ...column, model: DECISION_MODEL_ID }];
      },
    ),
  );

  if (!changed) {
    return { next: otherFields, changed: false };
  }

  return {
    next: { ...record, aiColumns: nextAiColumns },
    changed: true,
  };
};
