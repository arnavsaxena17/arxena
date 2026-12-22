import { isNonEmptyString } from '@sniptt/guards';
import {
  parseSourcingConstraints,
  parseSourcingScoring,
  type SourcingConstraint,
  type SourcingConstraintField,
  type SourcingMandate,
  type SourcingScoring,
  type SourcingSoftConstraint,
  uniqueSourcingTerms,
} from 'twenty-shared/arx';

import { type ParsedRequirement } from 'src/engine/core-modules/linkedin-query-generation/types/linkedin-query-generation.types';
import {
  type SourcingBrief,
  type SourcingCoverage,
} from 'src/engine/core-modules/outreach-command/utils/sourcing-ledger.util';

// The constraint, range, tier and scoring shapes live in twenty-shared/arx so
// the project's mandate, the judge and the UI read one definition
export type {
  SourcingConstraint,
  SourcingConstraintField,
  SourcingConstraintRange,
  SourcingConstraintTiers,
  SourcingScoring,
  SourcingSoftConstraint,
} from 'twenty-shared/arx';

// The typed requirement a run is planned, judged and stopped against. Stored
// on the ledger brief as `spec`; coverage and sources stay on the brief itself,
// so there is one place each is written.
export type SourcingSpecDraft = {
  hard: SourcingConstraint[];
  soft: SourcingSoftConstraint[];
  exclusions: SourcingConstraint[];
  // Expansions the compiler searches with; the constraints keep the user's form
  normalized: { titles: string[]; industries: string[] };
  target: { count: number | null; precisionFloor?: number };
  budgetUsd?: number;
  // How Agent 1 classified the ask, kept for the compiler (types A to D)
  queryType?: ParsedRequirement['query_type'];
  precisionVsRecall?: ParsedRequirement['precision_vs_recall'];
  // How passes are ranked: model-graded dimensions with their anchors. The
  // structured ranges sit on the soft constraints themselves.
  scoring?: SourcingScoring;
};

// What the loop reads: the stored spec plus the brief fields it depends on
export type SourcingSpec = SourcingSpecDraft & {
  coverage: SourcingCoverage;
  sources?: string[];
};

const uniqueTerms = uniqueSourcingTerms;

const constraintOf = (
  field: SourcingConstraintField,
  userWords: string,
  range?: SourcingConstraint['range'],
): SourcingConstraint => ({
  field,
  userWords: userWords.trim(),
  normalized: uniqueTerms([userWords]),
  ...(range !== undefined && { range }),
});

const constraintsOf = (
  field: SourcingConstraintField,
  values: string[] | undefined,
): SourcingConstraint[] =>
  (values ?? [])
    .filter(isNonEmptyString)
    .map((value) => constraintOf(field, value));

const yearsRangeOf = (
  parsed: ParsedRequirement,
): SourcingConstraint['range'] | undefined => {
  const min = parsed.years_min ?? undefined;
  const max = parsed.years_max ?? undefined;

  if (min === undefined && max === undefined) {
    return undefined;
  }

  return {
    ...(min !== undefined && { min }),
    ...(max !== undefined && { max }),
  };
};

// Agent 1 does not say what is required, so the split is fixed here: who the
// person is (role, seniority, place, employer, tenure) must hold; what they
// know ranks them. A high_precision ask makes skills and certifications hard
// too. Pay and age only a candidate can confirm, so they rank and never block.
export const sourcingSpecFromParsedRequirement = (
  parsed: ParsedRequirement,
  options?: { targetCount?: number | null; budgetUsd?: number },
): SourcingSpecDraft => {
  const yearsRange = yearsRangeOf(parsed);
  const isHighPrecision = parsed.precision_vs_recall === 'high_precision';

  const identity: SourcingConstraint[] = [
    ...(isNonEmptyString(parsed.position_title)
      ? [constraintOf('title', parsed.position_title)]
      : []),
    ...(isNonEmptyString(parsed.seniority_level)
      ? [constraintOf('seniority', parsed.seniority_level)]
      : []),
    ...constraintsOf('location', parsed.location),
    ...constraintsOf('company', parsed.target_companies),
    ...(isNonEmptyString(parsed.company_type)
      ? [constraintOf('company_type', parsed.company_type)]
      : []),
    ...(yearsRange !== undefined
      ? [
          constraintOf(
            'experience_years',
            parsed.experience_range ??
              `${yearsRange.min ?? ''}-${yearsRange.max ?? ''} years`,
            yearsRange,
          ),
        ]
      : []),
  ];

  const expertise: SourcingConstraint[] = [
    ...constraintsOf('skill', parsed.technical_skills),
    ...constraintsOf('certification', parsed.certifications),
  ];

  const context: SourcingSoftConstraint[] = [
    ...constraintsOf('industry', parsed.domain_expertise),
    ...constraintsOf('keyword', parsed.industry_terms),
    ...(isNonEmptyString(parsed.salary_range)
      ? [constraintOf('salary', parsed.salary_range)]
      : []),
    ...(isNonEmptyString(parsed.age_range)
      ? [constraintOf('age', parsed.age_range)]
      : []),
  ];

  return {
    hard: isHighPrecision ? [...identity, ...expertise] : identity,
    soft: isHighPrecision ? context : [...expertise, ...context],
    exclusions: [],
    normalized: {
      titles: uniqueTerms(
        isNonEmptyString(parsed.position_title) ? [parsed.position_title] : [],
      ),
      industries: uniqueTerms([
        ...parsed.domain_expertise,
        ...parsed.industry_terms,
      ]),
    },
    target: { count: options?.targetCount ?? null },
    ...(options?.budgetUsd !== undefined && { budgetUsd: options.budgetUsd }),
    queryType: parsed.query_type,
    precisionVsRecall: parsed.precision_vs_recall,
  };
};

const asStringArray = (value: unknown): string[] =>
  Array.isArray(value) ? value.filter(isNonEmptyString) : [];

const asFiniteNumber = (value: unknown): number | undefined => {
  const number = typeof value === 'string' ? Number(value) : value;

  return typeof number === 'number' && Number.isFinite(number)
    ? number
    : undefined;
};

const normalizeConstraints = (
  value: unknown,
  fallbackField: SourcingConstraintField,
): SourcingSoftConstraint[] | undefined =>
  parseSourcingConstraints(value, fallbackField);

// Same contract as normalizeSourcingBriefDraft: accept what a model writes (a
// string per constraint, a bare number for the target) and keep only the
// fields that are present, so a later brief refines the spec without
// restating it
export const normalizeSourcingSpecDraft = (
  value: unknown,
): Partial<SourcingSpecDraft> | undefined => {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return undefined;
  }

  const record = value as Record<string, unknown>;
  const hard = normalizeConstraints(record.hard, 'other');
  const soft = normalizeConstraints(record.soft, 'other');
  const exclusions = normalizeConstraints(record.exclusions, 'other');
  const normalizedRecord =
    typeof record.normalized === 'object' && record.normalized !== null
      ? (record.normalized as Record<string, unknown>)
      : undefined;
  const targetRecord =
    typeof record.target === 'object' && record.target !== null
      ? (record.target as Record<string, unknown>)
      : { count: record.target };
  const targetCount = asFiniteNumber(targetRecord.count);
  const precisionFloor = asFiniteNumber(targetRecord.precisionFloor);
  const budgetUsd = asFiniteNumber(record.budgetUsd);

  return {
    ...(hard !== undefined && {
      hard: hard.map(({ weight: _weight, ...constraint }) => constraint),
    }),
    ...(soft !== undefined && { soft }),
    ...(exclusions !== undefined && {
      exclusions: exclusions.map(
        ({ weight: _weight, ...constraint }) => constraint,
      ),
    }),
    ...(normalizedRecord !== undefined && {
      normalized: {
        titles: uniqueTerms(asStringArray(normalizedRecord.titles)),
        industries: uniqueTerms(asStringArray(normalizedRecord.industries)),
      },
    }),
    ...((targetCount !== undefined ||
      targetRecord.count === null ||
      precisionFloor !== undefined) && {
      target: {
        count:
          targetCount !== undefined && targetCount >= 0 ? targetCount : null,
        ...(precisionFloor !== undefined &&
          precisionFloor >= 0 &&
          precisionFloor <= 1 && { precisionFloor }),
      },
    }),
    ...(budgetUsd !== undefined && budgetUsd >= 0 && { budgetUsd }),
    ...(parseSourcingScoring(record.scoring) !== undefined && {
      scoring: parseSourcingScoring(record.scoring),
    }),
    ...(isNonEmptyString(record.queryType) &&
      ['A', 'B', 'C', 'D'].includes(record.queryType) && {
        queryType: record.queryType as SourcingSpecDraft['queryType'],
      }),
    ...(isNonEmptyString(record.precisionVsRecall) &&
      ['high_precision', 'high_recall', 'balanced'].includes(
        record.precisionVsRecall,
      ) && {
        precisionVsRecall:
          record.precisionVsRecall as SourcingSpecDraft['precisionVsRecall'],
      }),
  };
};

export const mergeSourcingSpec = (
  previous: SourcingSpecDraft | undefined,
  next: Partial<SourcingSpecDraft> | undefined,
): SourcingSpecDraft | undefined => {
  if (previous === undefined && next === undefined) {
    return undefined;
  }

  return {
    hard: [],
    soft: [],
    exclusions: [],
    normalized: { titles: [], industries: [] },
    target: { count: null },
    ...previous,
    ...next,
  };
};

// Splits on commas, ";" and new lines, but never inside brackets: "anyone at
// Modern Insulators (left on the tab, excluded from passes)" is one exclusion.
// Splitting inside the brackets made fragments the judge had to answer.
export const splitExclusionsText = (text: string | undefined): string[] => {
  const parts: string[] = [];
  let depth = 0;
  let current = '';

  for (const character of text ?? '') {
    if (character === '(' || character === '[') {
      depth += 1;
    } else if ((character === ')' || character === ']') && depth > 0) {
      depth -= 1;
    }

    if (depth === 0 && /[;,\n]/.test(character)) {
      parts.push(current);
      current = '';
    } else {
      current += character;
    }
  }

  parts.push(current);

  return parts
    .map((part) => part.trim().replace(/^(and|or)\s+/i, ''))
    .filter((part) => part.length > 0);
};

const exclusionsFromText = (text: string | undefined): SourcingConstraint[] =>
  splitExclusionsText(text)
    // Limits on the run ("do not open profiles") say nothing about a person
    .filter((part) => !/^(do not|don't)\b/i.test(part))
    // The criterion already reads "passes when this does NOT apply"
    .map((part) => part.replace(/^(not|no|exclude|excluding)\s+/i, ''))
    .map((part) => constraintOf('other', part));

// The spec the loop runs on. The requirement (hard, soft, exclusions, the
// expansions and the scoring) comes from the project's mandate when it has
// one; the run's own settings (target, budget, coverage, sources) always come
// from this thread's brief. A brief written before `spec` existed still
// yields one: criteria split by mustHave and the exclusions text fill what the
// stored spec leaves out.
export const resolveSourcingSpec = (
  brief: SourcingBrief | undefined,
  mandate?: SourcingMandate | null,
): SourcingSpec => {
  const stored = brief?.spec;
  const fromCriteria = (mustHave: boolean): SourcingConstraint[] =>
    (brief?.criteria ?? [])
      .filter((criterion) => criterion.mustHave === mustHave)
      .map((criterion) => constraintOf('other', criterion.description));
  const scoring = mandate?.scoring ?? stored?.scoring;

  return {
    hard: mandate?.hard ?? stored?.hard ?? fromCriteria(true),
    soft: mandate?.soft ?? stored?.soft ?? fromCriteria(false),
    exclusions:
      mandate?.exclusions ??
      stored?.exclusions ??
      exclusionsFromText(brief?.exclusions),
    normalized: mandate?.normalized ??
      stored?.normalized ?? { titles: [], industries: [] },
    target: stored?.target ?? { count: brief?.target ?? null },
    ...((stored?.budgetUsd ?? brief?.capsUsd?.run) !== undefined && {
      budgetUsd: stored?.budgetUsd ?? brief?.capsUsd?.run,
    }),
    ...(stored?.queryType !== undefined && { queryType: stored.queryType }),
    ...(stored?.precisionVsRecall !== undefined && {
      precisionVsRecall: stored.precisionVsRecall,
    }),
    ...(scoring !== undefined && { scoring }),
    coverage: brief?.coverage ?? 'best_effort',
    ...(brief?.sources !== undefined && { sources: brief.sources }),
  };
};

// What the judge is told the user is looking for: who is wanted, never the
// run's instructions (credits, sources, which searches to run), which read as
// requirements to a model
export const resolveJudgeRequest = (
  brief: SourcingBrief | undefined,
  mandate?: SourcingMandate | null,
): string | undefined => {
  const who = mandate?.who || brief?.who || '';

  return who.trim() === '' ? undefined : who.trim();
};

// The requirement half of a brief, as the project keeps it
export const mandateFromBrief = (
  brief: SourcingBrief,
  options: {
    version: number;
    threadId?: string;
    changeReason?: string;
    nowIso?: string;
  },
): SourcingMandate => {
  const spec = resolveSourcingSpec(brief);

  return {
    who: brief.who,
    hard: spec.hard,
    soft: spec.soft,
    exclusions: spec.exclusions,
    normalized: spec.normalized,
    ...(spec.scoring !== undefined && { scoring: spec.scoring }),
    ...(isNonEmptyString(brief.geography) && { geography: brief.geography }),
    ...(brief.persona !== undefined && { persona: brief.persona }),
    version: options.version,
    updatedAt: options.nowIso ?? new Date().toISOString(),
    ...(isNonEmptyString(options.threadId) && { threadId: options.threadId }),
    ...(isNonEmptyString(options.changeReason) && {
      changeReason: options.changeReason,
    }),
  };
};
