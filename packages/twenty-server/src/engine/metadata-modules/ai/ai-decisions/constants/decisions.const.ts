// OpenRouter's Decisions API. One endpoint fronts every decision model
// (TypeSafe Jev, Cloudflare Clef, Inception Mercury Decide, Liquid D1, Gemini
// Decision, ...), so a model is just a slug in the request body.
export const DECISIONS_ENDPOINT_URL =
  'https://openrouter.ai/api/alpha/decisions';

// Pseudo model id stored by callers and in workflow steps. It means "use the
// instance's configured decision model", so bumping DECISIONS_MODEL never
// requires rewriting stored rows.
export const DECISION_MODEL_ID = 'decisions';

// Wire model used when DECISIONS_MODEL is not configured.
export const DEFAULT_DECISION_WIRE_MODEL = 'typesafe/jev-1.14';

// Accepted ids for the decision engine. The jev entries are legacy: rows saved
// before the rename still resolve, so the data migration is not a hard cutover.
export const DECISION_MODEL_ALIASES = [
  DECISION_MODEL_ID,
  'jev',
  'typesafe-ai/jev',
  'typesafe/jev',
  'typesafe/jev-latest',
  'typesafe/jev-1.13',
  'typesafe/jev-1.14',
] as const;

export type DecisionModelDefinition = {
  // Slug sent to the Decisions API.
  wireModel: string;
  label: string;
  provider: string;
  // Whether the model accepts image parts in `state`.
  supportsImages: boolean;
};

// Models offered in the UI. Any other slug still works when passed explicitly.
export const DECISION_MODELS: DecisionModelDefinition[] = [
  {
    wireModel: 'typesafe/jev-1.14',
    label: 'TypeSafe Jev',
    provider: 'TypeSafe',
    supportsImages: true,
  },
  {
    wireModel: 'cloudflare/clef-flash',
    label: 'Cloudflare Clef Flash',
    provider: 'Cloudflare',
    supportsImages: false,
  },
  {
    wireModel: 'inception/mercury-decide',
    label: 'Inception Mercury Decide',
    provider: 'Inception',
    supportsImages: false,
  },
  {
    wireModel: 'google/gemini-decision-2',
    label: 'Gemini Decision 2',
    provider: 'Google',
    supportsImages: true,
  },
  {
    wireModel: 'liquid/d1.2',
    label: 'Liquid D1.2',
    provider: 'Liquid',
    supportsImages: true,
  },
];

// Probability at which a yes/no answer counts as yes.
export const DECISION_BOOLEAN_PROBABILITY_THRESHOLD = 0.5;

export const DEFAULT_DECISION_SCORE_CRITERIA = [
  '0',
  '1',
  '2',
  '3',
  '4',
  '5',
  '6',
  '7',
  '8',
  '9',
  '10',
] as const;
