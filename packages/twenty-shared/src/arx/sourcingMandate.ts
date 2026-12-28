// The sourcing mandate: who a project is looking for, typed so the judge, the
// rejudge, the "Judge selected" panel and the agent read one definition.
//
// It lives on project.outreachConfig.sourcingMandate. The sourcing ledger
// keeps each thread's run plan (sources, credits, caps, queries) and the
// history of mandate changes; the mandate itself is per project because the
// People tab and its verdicts are per project.
//
// The model does the scoring: it decides the must-haves, and grades the
// dimensions and the preferences here (pay, years, location) 1 to 5. Code only
// adds up the grades by weight.

export const SOURCING_CONSTRAINT_FIELDS = [
  'title',
  'seniority',
  'function',
  'industry',
  'company',
  'company_type',
  'location',
  'skill',
  'certification',
  'experience_years',
  'salary',
  'notice_period',
  'last_active',
  'age',
  'keyword',
  'other',
] as const;

export type SourcingConstraintField =
  (typeof SOURCING_CONSTRAINT_FIELDS)[number];

// Units: experience_years in years, salary in lakh a year, notice_period in
// days, last_active in days since the person was last seen
export type SourcingConstraintRange = {
  min?: number;
  max?: number;
  // The best fit inside the limits
  idealMin?: number;
  idealMax?: number;
};

// For industry, location and company: which values fit fully, which partly
export type SourcingConstraintTiers = {
  direct: string[];
  adjacent: string[];
  notRelevant: string[];
};

export type SourcingConstraint = {
  field: SourcingConstraintField;
  // As the user wrote it, so the confirm step and the report can quote it
  userWords: string;
  // Comparable forms: lowercased terms, expansions
  normalized: string[];
  range?: SourcingConstraintRange;
  tiers?: SourcingConstraintTiers;
};

export type SourcingSoftConstraint = SourcingConstraint & {
  // Relative weight among the scored parts; ranks rows, never blocks one
  weight?: number;
};

// A dimension the model grades 1 to 5. The agent names it for this mandate
// (relocation_likelihood) and writes what a 5, a 3 and a 1 look like.
export type SourcingScoringDimension = {
  key: string;
  // Relative to the other dimensions; 0 leaves it out
  weight: number;
  anchors: { high: string; mid: string; low: string };
};

export type SourcingScoring = {
  dimensions: SourcingScoringDimension[];
};

// What a mandate with no dimensions of its own is ranked on: one open question,
// so the model weighs whatever matters for that role
export const OVERALL_FIT_DIMENSION: SourcingScoringDimension = {
  key: 'overall_fit',
  weight: 100,
  anchors: {
    high: 'everything shown points to a strong fit for this role',
    mid: 'a plausible fit with gaps that matter for this role',
    low: 'little shown beyond the must-haves suggests a fit',
  },
};

// The bands the shown score sits in, by the outcome code computed. A pass
// always outranks an undecided row, which always outranks a fail.
export const SOURCING_SCORE_BANDS = {
  fail: { min: 0, max: 39 },
  unknown: { min: 40, max: 59 },
  pass: { min: 60, max: 100 },
} as const;

export type SourcingMandate = {
  // Who is wanted, in the user's words. This, not the run's instructions, is
  // what the judge is told the user is looking for.
  who: string;
  hard: SourcingConstraint[];
  soft: SourcingSoftConstraint[];
  exclusions: SourcingConstraint[];
  normalized: { titles: string[]; industries: string[] };
  scoring?: SourcingScoring;
  geography?: string;
  persona?: 'sales' | 'exec_search';
  version: number;
  updatedAt: string;
  // The thread that last promoted it, and why the must-haves changed
  threadId?: string;
  changeReason?: string;
};

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const readText = (value: unknown): string =>
  typeof value === 'string' ? value.trim() : '';

const asFiniteNumber = (value: unknown): number | undefined => {
  const number = typeof value === 'string' ? Number(value) : value;

  return typeof number === 'number' && Number.isFinite(number)
    ? number
    : undefined;
};

const asStringArray = (value: unknown): string[] =>
  Array.isArray(value)
    ? value.map(readText).filter((item) => item.length > 0)
    : typeof value === 'string'
      ? value
          .split(/[;\n]/)
          .map((item) => item.trim())
          .filter((item) => item.length > 0)
      : [];

export const normalizeSourcingTerm = (term: string): string =>
  term.trim().replace(/\s+/g, ' ').toLowerCase();

export const uniqueSourcingTerms = (terms: string[]): string[] => [
  ...new Set(
    terms.map(normalizeSourcingTerm).filter((term) => term.length > 0),
  ),
];

export const isSourcingConstraintField = (
  value: unknown,
): value is SourcingConstraintField =>
  typeof value === 'string' &&
  (SOURCING_CONSTRAINT_FIELDS as readonly string[]).includes(value);

const parseRange = (value: unknown): SourcingConstraintRange | undefined => {
  if (!isRecord(value)) {
    return undefined;
  }

  const range: SourcingConstraintRange = {};

  for (const key of ['min', 'max', 'idealMin', 'idealMax'] as const) {
    const number = asFiniteNumber(value[key]);

    if (number !== undefined) {
      range[key] = number;
    }
  }

  return Object.keys(range).length > 0 ? range : undefined;
};

const parseTiers = (value: unknown): SourcingConstraintTiers | undefined => {
  if (!isRecord(value)) {
    return undefined;
  }

  const tiers = {
    direct: uniqueSourcingTerms(asStringArray(value.direct)),
    adjacent: uniqueSourcingTerms(asStringArray(value.adjacent)),
    notRelevant: uniqueSourcingTerms(asStringArray(value.notRelevant)),
  };

  return tiers.direct.length +
    tiers.adjacent.length +
    tiers.notRelevant.length >
    0
    ? tiers
    : undefined;
};

// Accepts what a model writes: a bare string per constraint, description or
// text in place of userWords, an unknown field
export const parseSourcingConstraint = (
  value: unknown,
  fallbackField: SourcingConstraintField = 'other',
): SourcingSoftConstraint | undefined => {
  if (typeof value === 'string') {
    const userWords = value.trim();

    return userWords.length === 0
      ? undefined
      : {
          field: fallbackField,
          userWords,
          normalized: uniqueSourcingTerms([userWords]),
        };
  }

  if (!isRecord(value)) {
    return undefined;
  }

  const userWords = [value.userWords, value.description, value.text]
    .map(readText)
    .find((text) => text.length > 0);

  if (userWords === undefined) {
    return undefined;
  }

  const normalized = asStringArray(value.normalized);
  const range = parseRange(value.range);
  const tiers = parseTiers(value.tiers);
  const weight = asFiniteNumber(value.weight);

  return {
    field: isSourcingConstraintField(value.field) ? value.field : fallbackField,
    userWords,
    normalized:
      normalized.length > 0
        ? uniqueSourcingTerms(normalized)
        : uniqueSourcingTerms([userWords]),
    ...(range !== undefined && { range }),
    ...(tiers !== undefined && { tiers }),
    ...(weight !== undefined && weight > 0 && { weight }),
  };
};

export const parseSourcingConstraints = (
  value: unknown,
  fallbackField: SourcingConstraintField = 'other',
): SourcingSoftConstraint[] | undefined => {
  if (value === undefined || value === null) {
    return undefined;
  }

  const items = Array.isArray(value) ? value : [value];

  return items
    .map((item) => parseSourcingConstraint(item, fallbackField))
    .filter((item): item is SourcingSoftConstraint => item !== undefined);
};

const withoutWeight = ({
  weight: _weight,
  ...constraint
}: SourcingSoftConstraint): SourcingConstraint => constraint;

export const parseSourcingScoring = (
  value: unknown,
): SourcingScoring | undefined => {
  if (!isRecord(value)) {
    return undefined;
  }

  const dimensions = (
    Array.isArray(value.dimensions) ? value.dimensions : []
  ).flatMap((item): SourcingScoringDimension[] => {
    if (!isRecord(item)) {
      return [];
    }

    const key = readText(item.key);
    const weight = asFiniteNumber(item.weight);
    const written = isRecord(item.anchors) ? item.anchors : {};
    const anchors = {
      high: readText(written.high),
      mid: readText(written.mid),
      low: readText(written.low),
    };

    // Without its anchors the model has nothing to grade against
    return key !== '' &&
      weight !== undefined &&
      weight >= 0 &&
      Object.values(anchors).every((anchor) => anchor !== '')
      ? [{ key, weight, anchors }]
      : [];
  });

  return dimensions.length > 0 ? { dimensions } : undefined;
};

// A mandate with neither who nor a must-have is not a mandate
export const parseSourcingMandate = (
  value: unknown,
): SourcingMandate | null => {
  if (!isRecord(value)) {
    return null;
  }

  const who = readText(value.who);
  const hard = (parseSourcingConstraints(value.hard) ?? []).map(withoutWeight);

  if (who.length === 0 && hard.length === 0) {
    return null;
  }

  const normalized = isRecord(value.normalized) ? value.normalized : {};
  const scoring = parseSourcingScoring(value.scoring);
  const version = asFiniteNumber(value.version);
  const persona = readText(value.persona);

  return {
    who,
    hard,
    soft: parseSourcingConstraints(value.soft) ?? [],
    exclusions: (parseSourcingConstraints(value.exclusions) ?? []).map(
      withoutWeight,
    ),
    normalized: {
      titles: uniqueSourcingTerms(asStringArray(normalized.titles)),
      industries: uniqueSourcingTerms(asStringArray(normalized.industries)),
    },
    ...(scoring !== undefined && { scoring }),
    ...(readText(value.geography) !== '' && {
      geography: readText(value.geography),
    }),
    ...((persona === 'sales' || persona === 'exec_search') && { persona }),
    version: version !== undefined && version >= 1 ? Math.floor(version) : 1,
    updatedAt: readText(value.updatedAt) || new Date(0).toISOString(),
    ...(readText(value.threadId) !== '' && {
      threadId: readText(value.threadId),
    }),
    ...(readText(value.changeReason) !== '' && {
      changeReason: readText(value.changeReason),
    }),
  };
};
