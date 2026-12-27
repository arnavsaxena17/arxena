import { Injectable, Logger } from '@nestjs/common';

import {
  SOURCING_SCORE_BANDS,
  mergeSourcingScoring,
  type SourcingConstraintRange,
  type SourcingScoring,
} from 'twenty-shared/arx';
import { isDefined } from 'twenty-shared/utils';

import {
  describeFitment,
  scoreFitment,
  type FitmentCriterion,
  type FitmentStage,
} from 'src/engine/core-modules/judge/fitment-score.util';
import {
  rankFitment,
  SCORE_REASON_KEY,
  subscoresFromAnswers,
} from 'src/engine/core-modules/judge/fitment-ranking.util';
import {
  extractScoringInputs,
  type ScoringInputs,
} from 'src/engine/core-modules/judge/scoring-inputs.util';
import {
  gateConstraint,
  isCodeScoredConstraint,
  scoreStructuredParts,
  type StructuredPart,
} from 'src/engine/core-modules/judge/structured-score.util';
import {
  getFakeProfileThreshold,
  getFitmentThreshold,
  getSamePersonThreshold,
} from 'src/engine/core-modules/judge/fitment-threshold.util';
import {
  JudgeService,
  type JudgementOutcome,
  type JudgementRun,
  type JudgementSpec,
} from 'src/engine/core-modules/judge/judge.service';
import {
  buildScreenQuestions,
  hasTooLittleData,
  SCREEN_MODELS,
  type ScreenPass,
  screenPeople,
} from 'src/engine/core-modules/judge/screen-people.util';
import {
  buildFilterSystemPrompt,
  buildRecordText,
} from 'src/engine/core-modules/judge/ai-filter-engine/ai-filter-prompt';
import {
  type OutreachEntity,
  type OutreachRow,
} from 'src/engine/core-modules/outreach-command/rows/outreach-rows.types';
import { buildFakeProfileInvestigationBrief } from 'src/engine/core-modules/outreach-command/utils/outreach-fake-profile-investigation.util';
import {
  type SourcingConstraint,
  type SourcingSpec,
} from 'src/engine/core-modules/outreach-command/utils/sourcing-spec.util';
import {
  describeNaukriFieldsForJudge,
  isNaukriRowFields,
  NAUKRI_JUDGE_EVIDENCE_MAX_CHARS,
} from 'src/engine/core-modules/tool/tools/save-naukri-profile-tool/naukri-draft-to-outreach-row.util';
import { MeteredLlmService } from 'src/engine/core-modules/metered-llm/metered-llm.service';
import { AiFilterEngineService } from 'src/engine/core-modules/judge/ai-filter-engine/ai-filter-engine.service';
import { isRealEmployerName } from 'src/engine/core-modules/judge/ai-filter-engine/employer-facts.util';
import { DecisionsService } from 'src/engine/metadata-modules/ai/ai-decisions/services/decisions.service';

// People per model call: every person adds several questions
const BATCH_SIZE = 8;
const EVIDENCE_MAX_CHARS = 1500;
const CONCURRENT_CALLS = 8;

// Deciding whether an employer is an insulator maker or a hardware shop needs
// a model that knows companies; the decisions classifier answers "unknown"
// there and each unknown costs a Naukri profile credit.
// SOURCING_JUDGE_MODEL=decisions restores the classifier.
const sourcingJudgeModel = (): string | undefined => {
  const configured = process.env.SOURCING_JUDGE_MODEL?.trim();

  return configured === 'decisions'
    ? undefined
    : configured || 'google/gemini-3.8-flash';
};

// A cheap decision model reads everyone first and turns away the clear misses
// (see screenPeople). SOURCING_JUDGE_SCREEN=off sends everyone to the model.
const isScreenOn = (): boolean =>
  process.env.SOURCING_JUDGE_SCREEN?.trim().toLowerCase() !== 'off';

// The screen also settles the people it is sure meet every must-have, with
// grades for the ranking. SOURCING_JUDGE_SCREEN_PASS=off leaves every pass to
// the judge model.
const isScreenPassOn = (): boolean =>
  process.env.SOURCING_JUDGE_SCREEN_PASS?.trim().toLowerCase() !== 'off';

// The brief's own requirements, which the screen can answer. A user's extra
// criterion, a company target or the fake check is left to the judge model,
// so a judgement with any of those cannot be settled as a pass by the screen.
const SPEC_CRITERION_KEY = /^(hard|soft|exclude)_/;

const screenPlanOf = (
  asked: FitmentCriterion[],
): { criteria: FitmentCriterion[]; canPass: boolean } => {
  const canPass =
    isScreenPassOn() && asked.every(({ key }) => SPEC_CRITERION_KEY.test(key));

  // Turning people away needs only the hard requirements: exclusions alone
  // ruled out 0.3% of a search
  return {
    canPass,
    criteria: canPass
      ? asked
      : asked.filter(({ key }) => key.startsWith(HARD_KEY_PREFIX)),
  };
};

const MAX_PAIRS = 60;
const MAX_CRITERIA = 4;

// Requirements the person must meet, as opposed to exclusions
const HARD_KEY_PREFIX = 'hard_';
const FIT_KEY = 'fits';
const COMPANY_KEY = 'company';
const ROLE_KEY = 'role';
const FAKE_KEY = 'fake';
const SAME_PERSON_KEY = 'same';

// Search criteria often say "a title explicitly indicating X". A generic
// title with the specialty in the profile is still X, so the judge is told so.
export const GENERIC_TITLE_RULE =
  'A generic title (consultant, physician, doctor, specialist, manager, engineer) still matches when the headline, profile text, skills or degrees name the required specialty or function. Judge the person, not only the title wording.';

const FIT_CRITERION: FitmentCriterion = {
  key: FIT_KEY,
  description: 'fits the search',
  mustHave: true,
  weight: 1,
  values: ['true', 'false'],
  passValues: ['true'],
  failValues: ['false'],
};

const COMPANY_CRITERION: FitmentCriterion = {
  key: COMPANY_KEY,
  description: 'works at the target company or a related one',
  mustHave: true,
  weight: 1,
  values: ['same', 'related', 'different', 'unknown'],
  passValues: ['same', 'related'],
  failValues: ['different'],
};

const ROLE_CRITERION: FitmentCriterion = {
  key: ROLE_KEY,
  description: 'holds a wanted role',
  mustHave: true,
  weight: 1,
  values: ['exact', 'related', 'none'],
  passValues: ['exact', 'related'],
  failValues: ['none'],
};

const FAKE_CRITERION: FitmentCriterion = {
  key: FAKE_KEY,
  description: 'the profile looks fabricated',
  mustHave: false,
  weight: 1,
  values: ['true', 'false'],
  passValues: ['false'],
  failValues: ['true'],
};

const CRITERION_VALUES = ['match', 'unknown', 'mismatch'];

// One person or company as the judge reads it
export type SourcingJudgeSubject = {
  id: string;
  name: string;
  title: string;
  company: string;
  location: string;
  industry?: string;
  size?: string;
  // Text the subject was read from, when there is no profile
  evidence?: string;
  // Overrides EVIDENCE_MAX_CHARS: a Naukri row's evidence is every field it
  // holds, too long for the listing-text cap
  evidenceMaxChars?: number;
  // The full provider record; its education and experience feed the fake check
  profile?: unknown;
  contact?: string;
  // The structured fields code scores and gates on (years, pay, notice, last
  // active, location), read from the row the transformers wrote
  inputs?: ScoringInputs;
  // Current and recent employers, whose facts the screen reads
  employers?: string[];
};

// The company a person must work at, for company-anchored lookups
export type SourcingJudgeTarget = {
  company: string;
  alternateNames?: string[];
  roles?: string[];
  location?: string;
  // Short brand names collide (Plum the skincare brand, Plum the benefits
  // platform): the site and industry tell namesakes apart
  website?: string;
  industry?: string;
};

export type CompanyRelation = 'same' | 'related' | 'different' | 'unknown';
export type RoleFit = 'exact' | 'related' | 'none';

export type CriterionVerdict = {
  criterion: string;
  verdict: 'match' | 'unknown' | 'mismatch';
};

// The one verdict every sourcing path reads: the fitment score over the
// requirement (score, outcome, failed must-haves) plus what the judge said
// about the company, the role, the user's own criteria and the profile itself
export type SourcingJudgement = JudgementOutcome & {
  // What the score is made of ("Role 4/5 · Industry 5/5 · Exp 22 yrs")
  breakdown?: string;
  // The model's 1-5 grades, kept so a change to the weights or ranges
  // re-ranks without judging again
  subscores?: Record<string, number>;
  fitsSearch: boolean;
  likelyFake: boolean;
  company?: CompanyRelation;
  companyNote: string;
  role?: RoleFit;
  roleNote: string;
  // The user's stated criteria, read from the profile or evidence; reported,
  // not scored, because a snapshot often cannot answer them
  criteria?: CriterionVerdict[];
};

export type JudgeArgs = {
  // Pays for the model calls
  workspaceId: string;
  entity: OutreachEntity;
  subjects: SourcingJudgeSubject[];
  spec?: SourcingSpec;
  target?: SourcingJudgeTarget;
  criteria?: string[];
  checkFake?: boolean;
  request?: string;
  // Overrides the per-subject stage (profile when a profile is present,
  // snapshot otherwise). Naukri profile rows arrive at the profile stage
  // without a stored profile object.
  stage?: FitmentStage;
  // The cheap decision-model screen in front of the judge. Off for a hand
  // picked selection, so every row gets the model's full reason. Defaults to
  // SOURCING_JUDGE_SCREEN.
  screen?: boolean;
};

export type SourcingJudgePreview = {
  model: string;
  threshold: number;
  stage: FitmentStage;
  scoreBands: typeof SOURCING_SCORE_BANDS;
  criteria: Array<{
    key: string;
    description: string;
    mustHave: boolean;
    weight: number;
    answeredBy: 'model' | 'code';
  }>;
  structured: Array<{
    key: string;
    field: string;
    userWords: string;
    weight: number;
    range?: SourcingConstraint['range'];
    tiers?: SourcingConstraint['tiers'];
  }>;
  scoring?: SourcingScoring;
  screen: {
    on: boolean;
    models: Array<{ model: string; minSure: number }>;
    questions: Record<string, unknown>;
  };
  systemPrompt: string;
  records: Array<{
    id: string;
    name: string;
    text: string;
    inputs: ScoringInputs;
    gates: Record<string, string>;
    structured: StructuredPart[];
    decidedByCode: boolean;
  }>;
};

export type PersonToCompare = {
  id: string;
  name: string;
  title: string;
  company: string;
  linkedinUrl: string;
};

const countOf = (value: unknown): number =>
  Array.isArray(value) ? value.length : 0;

// How filled-in the profile is, stated plainly so the model need not infer it
// from missing fields
const describeProfileCompleteness = (profile: unknown): string => {
  const record =
    typeof profile === 'object' && profile !== null
      ? (profile as Record<string, unknown>)
      : {};
  const hasPhoto = [
    'avatar',
    'profile_pic_url',
    'profile_picture',
    'image',
  ].some((key) => typeof record[key] === 'string' && record[key] !== '');

  return `Completeness: photo=${hasPhoto ? 'yes' : 'no'}, followers=${String(record.followers ?? 'unknown')}, connections=${String(record.connections ?? 'unknown')}, education entries=${countOf(record.education)}, experience entries=${countOf(record.experience)}, about=${typeof record.about === 'string' && record.about !== '' ? 'yes' : 'no'}.`;
};

const profileBriefOf = (subject: SourcingJudgeSubject): string =>
  isDefined(subject.profile)
    ? `${describeProfileCompleteness(subject.profile)}\n${buildFakeProfileInvestigationBrief(subject.profile)}`.slice(
        0,
        1500,
      )
    : '';

const JUDGED_FIELDS = [
  'name',
  'title',
  'company',
  'location',
  'industry',
  'size',
  'evidence',
  'profile',
];

const RESDEX_PREVIEW_CONTACT =
  'Reachable: Naukri holds the phone and email and shows them when the profile is opened';

const toJudgedRecord = (
  subject: SourcingJudgeSubject,
): { id: string } & Record<string, unknown> => ({
  id: subject.id,
  name: subject.name,
  title: subject.title,
  company: subject.company,
  location: subject.location,
  ...(isDefined(subject.industry) && { industry: subject.industry }),
  ...(isDefined(subject.size) && { size: subject.size }),
  // A Naukri Hiring row is judged on this text alone at the profile stage,
  // where an unshown must-have fails: years, reporting line and screening
  // answers sit past the headline, so a short cut hides them
  evidence: (subject.evidence ?? '').slice(
    0,
    subject.evidenceMaxChars ?? EVIDENCE_MAX_CHARS,
  ),
  ...(isDefined(subject.profile)
    ? { profile: profileBriefOf(subject) }
    : isDefined(subject.contact) && { contact: subject.contact }),
});

// The current employer and the two before it: an industry must-have is often
// met by a past job
const employersOfRow = (row: OutreachRow): string[] => {
  const experience = row.otherFields?.experience;
  const past = Array.isArray(experience)
    ? experience.slice(0, 3).map((entry: unknown) => {
        const company =
          typeof entry === 'object' && entry !== null
            ? (entry as { company?: unknown }).company
            : undefined;

        return typeof company === 'object' && company !== null
          ? String((company as { name?: unknown }).name ?? '')
          : String(company ?? '');
      })
    : [];

  return [
    ...new Set([row.companyName ?? '', ...past].map((name) => name.trim())),
  ].filter(isRealEmployerName);
};

// A search row as a judge subject; its key is the id the verdict comes back on
export const toSourcingJudgeSubject = (
  row: OutreachRow,
): SourcingJudgeSubject => ({
  id: row.key,
  name: row.name,
  title: row.title,
  company: row.companyName,
  location: row.location || row.country,
  industry: row.industry,
  size: row.size,
  // A Naukri row is judged on every field it holds, not its short listing text
  ...(isNaukriRowFields(row.otherFields)
    ? {
        evidence: describeNaukriFieldsForJudge(row.otherFields),
        evidenceMaxChars: NAUKRI_JUDGE_EVIDENCE_MAX_CHARS,
      }
    : { evidence: row.about }),
  // A Resdex preview never shows contacts, so a "contactable" must-have would
  // leave every fitting row undecided until a paid profile open
  ...(row.otherFields?.dataSource === 'resdex_naukri' && {
    contact: RESDEX_PREVIEW_CONTACT,
  }),
  inputs: extractScoringInputs(row.otherFields, {
    location: row.location || row.country,
  }),
  employers: employersOfRow(row),
});

const describeConstraint = (constraint: SourcingConstraint): string => {
  const expansions = constraint.normalized.filter(
    (term) => term.toLowerCase() !== constraint.userWords.toLowerCase(),
  );
  const range =
    constraint.range === undefined
      ? ''
      : ` (${constraint.range.min ?? ''}–${constraint.range.max ?? ''})`;

  return `${constraint.field}: ${constraint.userWords}${range}${
    expansions.length > 0 ? ` (also counts: ${expansions.join(', ')})` : ''
  }`;
};

const describeRange = ({ min, max }: SourcingConstraintRange): string =>
  min !== undefined && max !== undefined
    ? `${min} to ${max}`
    : max !== undefined
      ? `up to ${max}`
      : `at least ${min}`;

// Level credibility weighs years and pay against this role, not the market,
// so its middle anchor carries the budget the mandate gives
export const withRoleBudget = (
  scoring: SourcingScoring,
  spec: Pick<SourcingSpec, 'hard' | 'soft'> | undefined,
): SourcingScoring => {
  const budget = [...(spec?.hard ?? []), ...(spec?.soft ?? [])].flatMap(
    ({ field, range }) =>
      (field === 'salary' || field === 'experience_years') &&
      (range?.min !== undefined || range?.max !== undefined)
        ? [
            field === 'salary'
              ? `pay ${describeRange(range)} lakh a year`
              : `${describeRange(range)} years of experience`,
          ]
        : [],
  );

  return budget.length === 0
    ? scoring
    : {
        ...scoring,
        dimensions: scoring.dimensions.map((dimension) =>
          dimension.key === 'level_credibility'
            ? {
                ...dimension,
                anchors: {
                  ...dimension.anchors,
                  mid: `${dimension.anchors.mid} (this role: ${budget.join(', ')})`,
                },
              }
            : dimension,
        ),
      };
};

// The brief's typed requirement as fitment criteria: hard constraints and
// exclusions must hold, soft ones only rank
export const buildSnapshotCriteriaFromSpec = (
  spec: SourcingSpec,
  entity: OutreachEntity,
): FitmentCriterion[] => {
  const titleRule = entity === 'people' ? `\n${GENERIC_TITLE_RULE}` : '';

  return [
    ...spec.hard.map((constraint, index) => ({
      key: `${HARD_KEY_PREFIX}${index}_${constraint.field}`,
      description: `${describeConstraint(constraint)}${
        constraint.field === 'title' ? titleRule : ''
      }`,
      mustHave: true,
      weight: 1,
    })),
    // A structured soft constraint with a range or tiers is scored by code
    // (codeScoredPartsOf), so the model is not asked it
    ...spec.soft.flatMap((constraint, index) =>
      isCodeScoredConstraint(constraint)
        ? []
        : [
            {
              key: `soft_${index}_${constraint.field}`,
              description: describeConstraint(constraint),
              mustHave: false,
              weight: constraint.weight ?? 1,
            },
          ],
    ),
    ...spec.exclusions.map((constraint, index) => ({
      key: `exclude_${index}_${constraint.field}`,
      description: `Passes when this does NOT apply. ${describeConstraint(constraint)}`,
      mustHave: true,
      weight: 1,
    })),
  ];
};

// A structured soft constraint's weight shares one scale with the scoring
// dimensions (30, 25, 20 by default)
const DEFAULT_STRUCTURED_WEIGHT = 10;

// Every people project ranks on how recently the person was active, unless
// the mandate says something about last_active itself
const DEFAULT_FRESHNESS_PART: CodeScoredParts['parts'][number] = {
  key: 'default_last_active',
  constraint: {
    field: 'last_active',
    userWords: 'Recently active or profile recently updated',
    normalized: [],
  },
  weight: DEFAULT_STRUCTURED_WEIGHT,
};

export type CodeScoredParts = {
  // Hard constraints code decides from the row's fields
  gates: Array<{ key: string; constraint: SourcingConstraint }>;
  // Soft constraints code scores for the ranking
  parts: Array<{ key: string; constraint: SourcingConstraint; weight: number }>;
};

// Keys match buildSnapshotCriteriaFromSpec, so a gate's verdict lands on the
// criterion the fingerprint and the score already know
export const codeScoredPartsOf = (
  spec: SourcingSpec | undefined,
  entity: OutreachEntity,
): CodeScoredParts =>
  !isDefined(spec) || entity !== 'people'
    ? { gates: [], parts: [] }
    : {
        gates: spec.hard.flatMap((constraint, index) =>
          isCodeScoredConstraint(constraint)
            ? [
                {
                  key: `${HARD_KEY_PREFIX}${index}_${constraint.field}`,
                  constraint,
                },
              ]
            : [],
        ),
        parts: [
          ...spec.soft.flatMap((constraint, index) =>
            isCodeScoredConstraint(constraint)
              ? [
                  {
                    key: `soft_${index}_${constraint.field}`,
                    constraint,
                    weight: constraint.weight ?? DEFAULT_STRUCTURED_WEIGHT,
                  },
                ]
              : [],
          ),
          ...([...spec.hard, ...spec.soft, ...spec.exclusions].some(
            (constraint) => constraint.field === 'last_active',
          )
            ? []
            : [DEFAULT_FRESHNESS_PART]),
        ],
      };

const emptyInputs = (): ScoringInputs => ({
  locations: [],
  preferredLocations: [],
});

const describeTarget = (target: SourcingJudgeTarget): string =>
  [
    `the target company is ${target.company}`,
    (target.alternateNames ?? []).length > 0
      ? `also known as ${(target.alternateNames ?? []).join(', ')}`
      : '',
    target.website !== undefined ? `its website is ${target.website}` : '',
    target.industry !== undefined ? `it is in ${target.industry}` : '',
    target.location !== undefined
      ? `the person must be based in ${target.location}`
      : '',
  ]
    .filter((part) => part !== '')
    .join('; ');

const userCriterionOf = (
  criterion: string,
  index: number,
): FitmentCriterion => ({
  key: `criterion${index}`,
  description: criterion,
  mustHave: false,
  weight: 1,
  values: CRITERION_VALUES,
  passValues: ['match'],
  failValues: ['mismatch'],
});

// The one judge for sourcing. Every path that decides whether a person or a
// company fits asks it the same way: the sourcing search tools and the
// per-tool search path (the brief's requirement), find_people_by_company and
// fetch_linkedin_profiles (a target company and role), the Bright Data
// natural-language search (the planner's relevance criteria). It also
// decides when two rows are the same person. A batch the model fails on is
// skipped: nobody is rejected, flagged or merged on a guess.
@Injectable()
export class SourcingJudgeService {
  private readonly logger = new Logger(SourcingJudgeService.name);

  constructor(
    private readonly judgeService: JudgeService,
    private readonly decisionsService: DecisionsService,
    private readonly aiFilterEngineService: AiFilterEngineService,
    private readonly meteredLlmService: MeteredLlmService,
  ) {}

  // Search rows against the brief's requirement, keyed by OutreachRow.key
  async judgeRows({
    workspaceId,
    entity,
    rows,
    spec,
    request,
    stage,
  }: {
    workspaceId: string;
    entity: OutreachEntity;
    rows: OutreachRow[];
    spec: SourcingSpec;
    request?: string;
    // Rows that carry a full profile (a Naukri Hiring Excel row) are judged
    // at the profile stage
    stage?: 'snapshot' | 'profile';
  }): Promise<Map<string, SourcingJudgement>> {
    return this.judge({
      workspaceId,
      entity,
      subjects: rows.map(toSourcingJudgeSubject),
      spec,
      ...(request !== undefined && { request }),
      ...(stage !== undefined && { stage }),
    });
  }

  // The general call. What is scored: the spec's constraints, and fit,
  // company and role when a target is given. What is only reported: the
  // user's extra criteria and the fake-profile flag. A subject with a profile
  // is judged at the profile stage (unknown fails), one without at the
  // snapshot stage (unknown waits for a profile fetch).
  // Everything one judgement decides before a model is called: what is
  // scored, what the model is asked, what code answers, and the spec sent.
  // judge() runs it; preview() shows it.
  private plan({
    workspaceId,
    entity,
    spec,
    target,
    criteria,
    checkFake = isDefined(target),
    request,
    stage,
  }: JudgeArgs) {
    const userCriteria = (criteria ?? [])
      .map((criterion) => criterion.trim())
      .filter((criterion) => criterion.length > 0)
      .slice(0, MAX_CRITERIA);
    const roles = (target?.roles ?? []).filter((role) => role !== '');
    const scored: FitmentCriterion[] = [
      ...(isDefined(spec) ? buildSnapshotCriteriaFromSpec(spec, entity) : []),
      ...(isDefined(target)
        ? [
            FIT_CRITERION,
            COMPANY_CRITERION,
            roles.length === 0
              ? ROLE_CRITERION
              : {
                  ...ROLE_CRITERION,
                  description: `holds one of the wanted roles (${roles.join(', ')}) now`,
                },
          ]
        : []),
    ];
    const codeScored = codeScoredPartsOf(spec, entity);
    const gatedKeys = new Set(codeScored.gates.map(({ key }) => key));
    const withFake = checkFake && entity === 'people';
    // Code answers the gated criteria, so the model is not asked them
    const asked = [
      ...scored.filter((criterion) => !gatedKeys.has(criterion.key)),
      ...userCriteria.map(userCriterionOf),
      ...(withFake ? [FAKE_CRITERION] : []),
    ];
    const threshold = getFitmentThreshold();
    // A target lookup asks who works there, not who is strongest
    const withScore = entity === 'people' && !isDefined(target);
    const scoring = withRoleBudget(mergeSourcingScoring(spec?.scoring), spec);
    const judgementSpec: JudgementSpec = {
      workspaceId,
      name: isDefined(target) ? 'People at company' : 'Sourcing snapshot',
      subject: entity === 'people' ? 'person' : 'company',
      stage: stage ?? 'snapshot',
      criteria: asked,
      request: [
        request ?? userCriteria.join('; '),
        target ? describeTarget(target) : '',
      ]
        .filter((part) => part !== '')
        .join('\n'),
      threshold,
      ...(isDefined(target) || withFake
        ? {
            fieldThresholds: {
              ...(isDefined(target) && { [FIT_KEY]: threshold }),
              ...(withFake && { [FAKE_KEY]: getFakeProfileThreshold() }),
            },
          }
        : {}),
      metadataFields: JUDGED_FIELDS,
      batchSize: BATCH_SIZE,
      concurrency: CONCURRENT_CALLS,
      ...(withScore && { scoring }),
      ...(isDefined(sourcingJudgeModel()) && {
        model: sourcingJudgeModel(),
      }),
    };
    const gateVerdictsOf = (
      subject: SourcingJudgeSubject,
    ): Record<string, string> =>
      Object.fromEntries(
        codeScored.gates.map(({ key, constraint }) => [
          key,
          gateConstraint(constraint, subject.inputs ?? emptyInputs()),
        ]),
      );

    return {
      userCriteria,
      scored,
      asked,
      codeScored,
      threshold,
      withScore,
      scoring,
      judgementSpec,
      gateVerdictsOf,
    };
  }

  // The general call. What is scored: the spec's constraints, and fit,
  // company and role when a target is given. What is only reported: the
  // user's extra criteria and the fake-profile flag. A subject with a profile
  // is judged at the profile stage (unknown fails), one without at the
  // snapshot stage (unknown waits for a profile fetch).
  async judge(args: JudgeArgs): Promise<Map<string, SourcingJudgement>> {
    const { subjects, target, stage, screen } = args;
    const judgements = new Map<string, SourcingJudgement>();
    const {
      userCriteria,
      scored,
      asked,
      codeScored,
      threshold,
      withScore,
      scoring,
      judgementSpec,
      gateVerdictsOf,
    } = this.plan(args);

    if (subjects.length === 0 || scored.length === 0) {
      return judgements;
    }

    try {
      const records = subjects.map(toJudgedRecord);
      // A row whose structured fields fail a hard limit fails without a model
      const gateFails = new Map<string, JudgementOutcome>();

      for (const subject of subjects) {
        const verdicts = gateVerdictsOf(subject);

        if (Object.values(verdicts).includes('fail')) {
          const fitment = scoreFitment({
            criteria: scored,
            verdicts,
            stage: stage ?? 'snapshot',
            threshold,
          });

          gateFails.set(subject.id, {
            ...fitment,
            verdicts,
            reason: describeFitment(fitment, scored),
          });
        }
      }

      // A person with nothing to judge is not sent to the model, whose verdict
      // would be a guess from a name
      const tooLittleData = new Map(
        args.entity === 'people'
          ? records
              .filter(
                (record) =>
                  !gateFails.has(record.id) && hasTooLittleData(record),
              )
              .map((record) => [
                record.id,
                this.tooLittleDataOutcome(judgementSpec, threshold),
              ])
          : [],
      );
      const remaining = records.filter(
        (record) => !gateFails.has(record.id) && !tooLittleData.has(record.id),
      );
      const screenedOut =
        withScore &&
        isDefined(judgementSpec.model) &&
        (screen ?? isScreenOn()) &&
        asked.some(({ key }) => key.startsWith(HARD_KEY_PREFIX))
          ? await this.screen(
              remaining,
              judgementSpec,
              threshold,
              subjects,
              screenPlanOf(asked),
            )
          : new Map<string, JudgementOutcome>();
      const toJudge = remaining.filter((record) => !screenedOut.has(record.id));
      const judged = await this.judgeService.judgeStage(toJudge, judgementSpec);

      if (toJudge.length > 0) {
        this.logJudgeRun(toJudge.length, judged);
      }
      const results = new Map([
        ...gateFails,
        ...tooLittleData,
        ...screenedOut,
        ...judged.results,
      ]);

      for (const subject of subjects) {
        const result = results.get(subject.id);

        if (!isDefined(result)) {
          continue;
        }

        judgements.set(
          subject.id,
          this.toJudgement(
            {
              ...result,
              verdicts: { ...result.verdicts, ...gateVerdictsOf(subject) },
            },
            subject,
            scored,
            userCriteria,
            target,
            stage,
            withScore ? { scoring, parts: codeScored.parts } : undefined,
          ),
        );
      }
    } catch (error) {
      this.logger.warn(
        `Judging failed for a batch: ${error instanceof Error ? error.message : String(error)}`,
      );
    }

    return judgements;
  }

  // What judge() would send, without calling a model: the criteria and what
  // answers each, the screen's questions, the judge's system prompt and each
  // person's record as the model reads it
  preview(args: JudgeArgs): SourcingJudgePreview {
    const { subjects, stage, screen } = args;
    const {
      scored,
      asked,
      codeScored,
      threshold,
      withScore,
      scoring,
      judgementSpec,
      gateVerdictsOf,
    } = this.plan(args);
    const filterSpec = this.judgeService.toFilterSpec(judgementSpec);
    const askedKeys = new Set(asked.map(({ key }) => key));
    const screenPlan = screenPlanOf(asked);
    const screenOn =
      withScore &&
      isDefined(judgementSpec.model) &&
      (screen ?? isScreenOn()) &&
      asked.some(({ key }) => key.startsWith(HARD_KEY_PREFIX));

    return {
      model: judgementSpec.model ?? 'decisions',
      threshold,
      stage: stage ?? 'snapshot',
      scoreBands: SOURCING_SCORE_BANDS,
      criteria: scored.map((criterion) => ({
        key: criterion.key,
        description: criterion.description,
        mustHave: criterion.mustHave,
        weight: criterion.weight,
        answeredBy: askedKeys.has(criterion.key) ? 'model' : 'code',
      })),
      structured: codeScored.parts.map(({ key, constraint, weight }) => ({
        key,
        field: constraint.field,
        userWords: constraint.userWords,
        weight,
        ...(constraint.range !== undefined && { range: constraint.range }),
        ...(constraint.tiers !== undefined && { tiers: constraint.tiers }),
      })),
      scoring: withScore ? scoring : undefined,
      screen: {
        on: screenOn,
        models: SCREEN_MODELS.map(({ model, minSure }) => ({
          model,
          minSure,
        })),
        questions: screenOn
          ? buildScreenQuestions(
              screenPlan.criteria,
              screenPlan.canPass ? judgementSpec.scoring : undefined,
            )
          : {},
      },
      systemPrompt: buildFilterSystemPrompt(filterSpec),
      records: subjects.map((subject) => {
        const record = toJudgedRecord(subject);
        const gates = gateVerdictsOf(subject);

        return {
          id: subject.id,
          name: subject.name,
          text: buildRecordText(record, JUDGED_FIELDS),
          inputs: subject.inputs ?? emptyInputs(),
          gates,
          structured: scoreStructuredParts(
            codeScored.parts,
            subject.inputs ?? emptyInputs(),
          ),
          // A hard limit it fails is decided by code, with no model call
          decidedByCode: Object.values(gates).includes('fail'),
        };
      }),
    };
  }

  // Every criterion unknown: at the snapshot stage that waits for a profile
  // fetch, at a later stage, with nothing left to fetch, it fails
  private tooLittleDataOutcome(
    spec: JudgementSpec,
    threshold: number,
  ): JudgementOutcome {
    const fitment = scoreFitment({
      criteria: spec.criteria,
      verdicts: {},
      stage: spec.stage,
      threshold,
    });

    return {
      ...fitment,
      verdicts: {},
      reason:
        fitment.outcome === 'unknown'
          ? 'Too little data to judge; needs the full profile'
          : 'Too little data to judge: no real title, employer or work history shown',
    };
  }

  // One line per batch the judge model read, so its spend shows next to the
  // screen's
  private logJudgeRun(
    people: number,
    { results, stats }: Partial<JudgementRun>,
  ): void {
    if (!isDefined(stats)) {
      return;
    }

    const billed = (stats.billedCostUsd ?? 0) > 0;
    const cost =
      typeof stats.estimatedCostUsd === 'number'
        ? `$${stats.estimatedCostUsd.toFixed(4)}${billed ? '' : ' estimated'}`
        : 'billed by the gateway';

    this.logger.log(
      `Judged ${people} people with ${stats.model} in ${stats.durationMs} ms: ${stats.calls} calls, ${stats.inputTokens} in (${stats.cachedInputTokens ?? 0} cached) / ${stats.outputTokens} out tokens, ${cost}, ${results?.size ?? 0} answered${stats.retriedRecords > 0 ? `, ${stats.retriedRecords} retried alone` : ''}`,
    );
  }

  // The people a cheap model is sure fail a must-have, or sure show too little
  // to judge. When it cannot answer, nobody is screened out and the model
  // reads everyone.
  private async screen(
    records: Array<{ id: string } & Record<string, unknown>>,
    spec: JudgementSpec,
    threshold: number,
    subjects: SourcingJudgeSubject[],
    plan: { criteria: FitmentCriterion[]; canPass: boolean },
  ): Promise<Map<string, JudgementOutcome>> {
    const startedAt = Date.now();
    const screenedIds = new Set(records.map(({ id }) => id));
    const employersById = new Map(
      subjects
        .filter(({ id }) => screenedIds.has(id))
        .map(({ id, company, employers }) => [
          id,
          employers ?? (isRealEmployerName(company ?? '') ? [company] : []),
        ]),
    );
    const employerFacts = await this.aiFilterEngineService.describeEmployers(
      [...employersById.values()].flat(),
      spec.workspaceId,
    );
    const {
      sureFails,
      surePasses,
      tooLittleData,
      unanswered,
      inputTokens,
      costUsd,
    } = await screenPeople({
      decisionsService: {
        evaluate: (request) =>
          this.meteredLlmService.evaluateDecision(
            { workspaceId: spec.workspaceId, feature: 'AI_FILTERING' },
            this.decisionsService,
            request,
          ),
      },
      records,
      employersById,
      employerFacts,
      criteria: plan.criteria,
      canPass: plan.canPass,
      scoring: spec.scoring,
    });
    const passes = this.screenPassOutcomes(surePasses, spec, threshold);
    const toModel =
      records.length - sureFails.size - tooLittleData.size - passes.size;

    this.logger.log(
      `Screened ${records.length} people in ${Date.now() - startedAt} ms (${inputTokens} tokens, $${costUsd.toFixed(4)}): ${sureFails.size} clearly fail, ${passes.size} clearly pass, ${tooLittleData.size} too little data, ${toModel} go to ${spec.model}${unanswered > 0 ? `, ${unanswered} of them unanswered by the screen` : ''}`,
    );

    return new Map([
      ...passes,
      ...[...tooLittleData].map(
        (id) => [id, this.tooLittleDataOutcome(spec, threshold)] as const,
      ),
      ...[...sureFails].map(([id, verdicts]) => {
        const fitment = scoreFitment({
          criteria: spec.criteria,
          verdicts,
          stage: spec.stage,
          threshold,
        });

        return [
          id,
          {
            ...fitment,
            verdicts,
            reason: describeFitment(fitment, spec.criteria),
          },
        ] as const;
      }),
    ]);
  }

  // A person the screen is sure meets every must-have is settled only when the
  // score rule passes them too: an unknown nice-to-have at a later stage can
  // still drop them under the bar, and the judge model reads them instead
  private screenPassOutcomes(
    surePasses: Map<string, ScreenPass>,
    spec: JudgementSpec,
    threshold: number,
  ): Map<string, JudgementOutcome> {
    const outcomes = new Map<string, JudgementOutcome>();

    for (const [id, { verdicts, answers, model }] of surePasses) {
      const fitment = scoreFitment({
        criteria: spec.criteria,
        verdicts,
        stage: spec.stage,
        threshold,
      });

      if (fitment.outcome !== 'pass') {
        continue;
      }

      outcomes.set(id, {
        ...fitment,
        verdicts,
        answers,
        reason: `${describeFitment(fitment, spec.criteria)}. Settled by the ${model} screen`,
      });
    }

    return outcomes;
  }

  // Rows the model says are the same person, as duplicate id -> kept id. Only
  // pairs that could plausibly be one person are asked about.
  async findDuplicates({
    workspaceId,
    people,
  }: {
    workspaceId: string;
    people: PersonToCompare[];
  }): Promise<Map<string, string>> {
    const duplicates = new Map<string, string>();
    const pairs: Array<[PersonToCompare, PersonToCompare]> = [];
    const tokensOf = (name: string): string[] =>
      name
        .toLowerCase()
        .split(/[^a-z0-9]+/)
        .filter((token) => token.length >= 3);

    for (let first = 0; first < people.length; first += 1) {
      for (let second = first + 1; second < people.length; second += 1) {
        const a = people[first];
        const b = people[second];
        const sharesName = tokensOf(a.name).some((token) =>
          tokensOf(b.name).some(
            (other) =>
              other === token ||
              (token.length >= 5 &&
                other.length >= 5 &&
                (token.startsWith(other.slice(0, 4)) ||
                  other.startsWith(token.slice(0, 4)))),
          ),
        );

        if (sharesName && pairs.length < MAX_PAIRS) {
          pairs.push([a, b]);
        }
      }
    }

    if (pairs.length === 0) {
      return duplicates;
    }

    const pairRecords = pairs.map(([first, second], index) => ({
      id: `pair${index}`,
      first: [first.name, first.title, first.company, first.linkedinUrl].join(
        ' | ',
      ),
      second: [
        second.name,
        second.title,
        second.company,
        second.linkedinUrl,
      ].join(' | '),
    }));

    try {
      const { results } = await this.judgeService.judgeStage(pairRecords, {
        workspaceId,
        name: 'Same person',
        subject: 'person',
        stage: 'profile',
        criteria: [
          {
            key: SAME_PERSON_KEY,
            description:
              'the two rows are the same real person. A spelling slip, transliteration, nickname, initials or word order of one name at the same company, with a compatible role, is the same person. Different given names, or clearly different roles at the same company (a founder and the CFO), are different people. Different LinkedIn URLs are different profiles: say same person only when name, company and role all agree. When unsure, false.',
            mustHave: true,
            weight: 1,
            values: ['true', 'false'],
            passValues: ['true'],
            failValues: ['false'],
          },
        ],
        threshold: getSamePersonThreshold(),
        metadataFields: ['first', 'second'],
        batchSize: pairs.length,
        concurrency: 1,
      });

      pairs.forEach(([first, second], index) => {
        if (results.get(`pair${index}`)?.outcome !== 'pass') {
          return;
        }

        // keep the row that has a profile URL, else the earlier one
        const [kept, dropped] =
          first.linkedinUrl === '' && second.linkedinUrl !== ''
            ? [second, first]
            : [first, second];

        if (!duplicates.has(kept.id) && !duplicates.has(dropped.id)) {
          duplicates.set(dropped.id, kept.id);
        }
      });
    } catch (error) {
      this.logger.warn(
        `Duplicate check failed: ${error instanceof Error ? error.message : String(error)}`,
      );
    }

    return duplicates;
  }

  // The fitment score is recomputed over the scored criteria only, so the
  // reported-only questions (user criteria, fake) never move the outcome
  private toJudgement(
    result: JudgementOutcome,
    subject: SourcingJudgeSubject,
    scored: FitmentCriterion[],
    userCriteria: string[],
    target: SourcingJudgeTarget | undefined,
    stage: FitmentStage | undefined,
    ranking:
      | { scoring: SourcingScoring; parts: CodeScoredParts['parts'] }
      | undefined,
  ): SourcingJudgement {
    const fitment = scoreFitment({
      criteria: scored,
      verdicts: result.verdicts,
      stage: stage ?? (isDefined(subject.profile) ? 'profile' : 'snapshot'),
      threshold: getFitmentThreshold(),
    });
    const criterionVerdicts: CriterionVerdict[] = userCriteria.map(
      (criterion, index) => {
        const verdict = result.verdicts[`criterion${index}`];

        return {
          criterion,
          verdict:
            verdict === 'pass'
              ? 'match'
              : verdict === 'fail'
                ? 'mismatch'
                : 'unknown',
        };
      },
    );

    // Company, role and fake are read from the model's own answers: the
    // pass / fail mapping cannot tell "same" from "related", and the fake
    // question passes when the profile is NOT fake
    const answers = result.answers ?? {};
    const answerOf = (key: string): string =>
      String(answers[key] ?? '').toLowerCase();
    const rank = isDefined(ranking)
      ? rankFitment({
          result: fitment,
          subscores: subscoresFromAnswers(answers, ranking.scoring),
          structured: scoreStructuredParts(
            ranking.parts,
            subject.inputs ?? emptyInputs(),
          ),
          scoring: ranking.scoring,
        })
      : undefined;
    const scoreReason =
      typeof answers[SCORE_REASON_KEY] === 'string'
        ? String(answers[SCORE_REASON_KEY]).trim()
        : '';
    const reason = isDefined(rank)
      ? // The rule's own percentage would contradict the ranked score
        result.reason
          .replace(/ \(\d+% against \d+%\)/, '')
          .concat(
            fitment.outcome !== 'fail' && scoreReason !== ''
              ? ` Ranked on: ${scoreReason}`
              : '',
          )
      : result.reason;

    return {
      ...result,
      ...fitment,
      reason,
      ...(isDefined(rank) && {
        score: rank.score,
        breakdown: rank.breakdown,
        subscores: rank.subscores,
      }),
      fitsSearch: isDefined(target)
        ? result.verdicts[FIT_KEY] !== 'fail'
        : fitment.outcome !== 'fail',
      likelyFake: answerOf(FAKE_KEY) === 'true',
      ...(isDefined(target) && {
        company: (COMPANY_CRITERION.values ?? []).includes(
          answerOf(COMPANY_KEY),
        )
          ? (answerOf(COMPANY_KEY) as CompanyRelation)
          : 'unknown',
        role: (ROLE_CRITERION.values ?? []).includes(answerOf(ROLE_KEY))
          ? (answerOf(ROLE_KEY) as RoleFit)
          : 'none',
      }),
      companyNote: '',
      roleNote: '',
      ...(criterionVerdicts.length > 0 && { criteria: criterionVerdicts }),
    };
  }
}
