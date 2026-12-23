// The sourcing mandate: who a project is looking for, typed so the judge, the
// rejudge, the "Judge selected" panel and the agent read one definition.
//
// It lives on project.outreachConfig.sourcingMandate. The sourcing ledger
// keeps each thread's run plan (sources, credits, caps, queries) and the
// history of mandate changes; the mandate itself is per project because the
// People tab and its verdicts are per project.
//
// Scoring is split by who can do it reliably: code scores the structured
// fields the source transformers write (years, pay, notice, last active,
// location) against the ranges here, and the model scores the dimensions that
// need reading (role level, industry closeness, scale) against the anchors.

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
  // The band that scores full marks; between min and idealMin (or idealMax
  // and max) the score falls off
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

export const SOURCING_SCORING_DIMENSION_KEYS = [
  'role_level',
  'industry_closeness',
  'scale',
  'level_credibility',
  'employer_calibre',
  'career_trajectory',
  'career_stability',
  'education_tier',
] as const;

export type SourcingScoringDimensionKey =
  (typeof SOURCING_SCORING_DIMENSION_KEYS)[number];

// A dimension the model grades 1 to 5
export type SourcingScoringDimension = {
  key: SourcingScoringDimensionKey;
  weight: number;
  anchors: { high: string; mid: string; low: string };
};

// The level of the role being hired for; it picks the default weights.
// Title taxonomy std_grade values map onto it (toSourcingRoleGrade).
export const SOURCING_ROLE_GRADES = ['leadership', 'mid', 'entry'] as const;

export type SourcingRoleGrade = (typeof SOURCING_ROLE_GRADES)[number];

// The mandate's own choices. Any dimension it leaves out keeps the grade's
// default weight and anchors; weight 0 turns a dimension off.
export type SourcingScoring = {
  grade?: SourcingRoleGrade;
  // Title taxonomy std_function_root (sales, engineering, ...); picks the
  // default anchors
  functionRoot?: string;
  dimensions: SourcingScoringDimension[];
};

// The bands the shown score sits in, by the outcome code computed. A pass
// always outranks an undecided row, which always outranks a fail.
export const SOURCING_SCORE_BANDS = {
  fail: { min: 0, max: 39 },
  unknown: { min: 40, max: 59 },
  pass: { min: 60, max: 100 },
} as const;

const DIMENSION_ANCHORS: Record<
  SourcingScoringDimensionKey,
  SourcingScoringDimension['anchors']
> = {
  role_level: {
    high: 'already holds the role asked for, or one above it, at a comparable employer',
    mid: 'one step below the role asked for',
    low: 'two or more steps below the role asked for',
  },
  industry_closeness: {
    high: 'works in exactly the industry and function asked for now, with years in it',
    mid: 'an adjacent industry now, or the exact one in the previous job',
    low: 'only a thin link to the industry',
  },
  scale: {
    high: 'runs a large operation: a whole plant or several sites, large headcount or budget',
    mid: 'one mid-size unit or a large department',
    low: 'a line, a shift or a small workshop',
  },
  level_credibility: {
    high: 'the level is backed by years and scope; pay below the budget is explained by a long stay (5+ years) at one employer',
    mid: "level, years and pay fit the role's budget",
    low: 'the title runs ahead of the years and pay, with no long tenure to explain the gap',
  },
  employer_calibre: {
    high: 'current or recent employers lead their field, compete directly with the hiring company, or are of the same tier',
    mid: 'known mid-tier employers',
    low: 'small or little-known employers with no sign of comparable standards',
  },
  career_trajectory: {
    high: 'steady step-ups: a promotion or a larger role with each move',
    mid: 'mostly lateral moves, or growth that has slowed',
    low: 'flat for years, or moves into smaller roles',
  },
  career_stability: {
    high: 'stays of 3 or more years in recent roles; short stints only early in the career',
    mid: 'one recent stay under 2 years, or several short ones early on',
    low: 'two or more recent stays under 2 years: switching every year or so',
  },
  education_tier: {
    high: 'a top-tier institute for the field, or the institutes the mandate names',
    mid: 'a recognised college with a relevant degree',
    low: 'no relevant degree shown, or one from a little-known institution',
  },
};

// Anchors written for one function root, over the defaults above. Empty for
// now: every root uses the defaults until projects show what fits each.
// Keys are lowercase std_function_root values, e.g.
// sales: { scale: { high: '...', mid: '...', low: '...' } }
const FUNCTION_ROOT_ANCHORS: Record<
  string,
  Partial<
    Record<SourcingScoringDimensionKey, SourcingScoringDimension['anchors']>
  >
> = {};

// Weights by role grade, out of 100. Leadership leans on scale and staying
// power, entry on education; mid sits in between.
const GRADE_WEIGHTS: Record<
  SourcingRoleGrade,
  Record<SourcingScoringDimensionKey, number>
> = {
  leadership: {
    role_level: 20,
    industry_closeness: 15,
    scale: 15,
    level_credibility: 10,
    employer_calibre: 10,
    career_trajectory: 10,
    career_stability: 15,
    education_tier: 5,
  },
  mid: {
    role_level: 25,
    industry_closeness: 20,
    scale: 10,
    level_credibility: 15,
    employer_calibre: 10,
    career_trajectory: 10,
    career_stability: 5,
    education_tier: 5,
  },
  entry: {
    role_level: 20,
    industry_closeness: 20,
    scale: 5,
    level_credibility: 10,
    employer_calibre: 10,
    career_trajectory: 5,
    career_stability: 5,
    education_tier: 25,
  },
};

const DEFAULT_ROLE_GRADE: SourcingRoleGrade = 'mid';

export const defaultSourcingScoring = (
  grade: SourcingRoleGrade = DEFAULT_ROLE_GRADE,
  functionRoot?: string,
): SourcingScoring => ({
  grade,
  ...(functionRoot !== undefined && { functionRoot }),
  dimensions: SOURCING_SCORING_DIMENSION_KEYS.map((key) => ({
    key,
    weight: GRADE_WEIGHTS[grade][key],
    anchors:
      FUNCTION_ROOT_ANCHORS[functionRoot ?? '']?.[key] ??
      DIMENSION_ANCHORS[key],
  })),
});

export const DEFAULT_SOURCING_SCORING: SourcingScoring =
  defaultSourcingScoring();

// Title taxonomy std_grade (ceo, leadership, senior, mid, entry, intern) or a
// role grade itself
export const toSourcingRoleGrade = (
  value: unknown,
): SourcingRoleGrade | undefined => {
  const grade = typeof value === 'string' ? value.trim().toLowerCase() : '';

  return ['ceo', 'leadership', 'senior'].includes(grade)
    ? 'leadership'
    : grade === 'mid'
      ? 'mid'
      : ['entry', 'intern'].includes(grade)
        ? 'entry'
        : undefined;
};

// What the judge grades: the grade's defaults, with the mandate's own weights
// and anchors over them. A dimension weighted 0 is not asked at all.
export const mergeSourcingScoring = (
  scoring: SourcingScoring | undefined,
): SourcingScoring => {
  const base = defaultSourcingScoring(scoring?.grade, scoring?.functionRoot);

  return {
    ...base,
    dimensions: base.dimensions
      .map(
        (dimension) =>
          scoring?.dimensions.find(({ key }) => key === dimension.key) ??
          dimension,
      )
      .filter((dimension) => dimension.weight > 0),
  };
};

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

  const grade = toSourcingRoleGrade(value.grade);
  const functionRoot = readText(value.functionRoot).toLowerCase();
  // A dimension's missing weight or anchor comes from this grade and root
  const defaults = defaultSourcingScoring(grade, functionRoot || undefined);
  const dimensions = (
    Array.isArray(value.dimensions) ? value.dimensions : []
  ).flatMap((item): SourcingScoringDimension[] => {
    if (!isRecord(item)) {
      return [];
    }

    const key = readText(item.key);
    const fallback = defaults.dimensions.find(
      (dimension) => dimension.key === key,
    );

    if (fallback === undefined) {
      return [];
    }

    const weight = asFiniteNumber(item.weight);
    const anchors = isRecord(item.anchors) ? item.anchors : {};

    return [
      {
        key: fallback.key,
        weight: weight !== undefined && weight >= 0 ? weight : fallback.weight,
        anchors: {
          high: readText(anchors.high) || fallback.anchors.high,
          mid: readText(anchors.mid) || fallback.anchors.mid,
          low: readText(anchors.low) || fallback.anchors.low,
        },
      },
    ];
  });

  return dimensions.length > 0 || grade !== undefined || functionRoot !== ''
    ? {
        ...(grade !== undefined && { grade }),
        ...(functionRoot !== '' && { functionRoot }),
        dimensions,
      }
    : undefined;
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

export const resolveSourcingScoring = (
  mandate: Pick<SourcingMandate, 'scoring'> | null | undefined,
): SourcingScoring => mergeSourcingScoring(mandate?.scoring);
