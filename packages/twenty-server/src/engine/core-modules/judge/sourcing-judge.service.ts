import { Injectable, Logger } from '@nestjs/common';

import { isDefined } from 'twenty-shared/utils';

import {
  scoreFitment,
  type FitmentCriterion,
  type FitmentStage,
} from 'src/engine/core-modules/judge/fitment-score.util';
import {
  getFakeProfileThreshold,
  getFitmentThreshold,
  getSamePersonThreshold,
} from 'src/engine/core-modules/judge/fitment-threshold.util';
import {
  JudgeService,
  type JudgementOutcome,
} from 'src/engine/core-modules/judge/judge.service';
import {
  type OutreachEntity,
  type OutreachRow,
} from 'src/engine/core-modules/outreach-command/rows/outreach-rows.types';
import { buildFakeProfileInvestigationBrief } from 'src/engine/core-modules/outreach-command/utils/outreach-fake-profile-investigation.util';
import {
  type SourcingConstraint,
  type SourcingSpec,
} from 'src/engine/core-modules/outreach-command/utils/sourcing-spec.util';

// People per model call: every person adds several questions
const BATCH_SIZE = 8;
const CONCURRENT_CALLS = 4;
const MAX_PAIRS = 60;
const MAX_CRITERIA = 4;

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
  // The full provider record; its education and experience feed the fake check
  profile?: unknown;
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
  evidence: (subject.evidence ?? '').slice(0, 250),
  ...(isDefined(subject.profile) && { profile: profileBriefOf(subject) }),
});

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
  evidence: row.about,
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

// The brief's typed requirement as fitment criteria: hard constraints and
// exclusions must hold, soft ones only rank
export const buildSnapshotCriteriaFromSpec = (
  spec: SourcingSpec,
  entity: OutreachEntity,
): FitmentCriterion[] => {
  const titleRule = entity === 'people' ? `\n${GENERIC_TITLE_RULE}` : '';

  return [
    ...spec.hard.map((constraint, index) => ({
      key: `hard_${index}_${constraint.field}`,
      description: `${describeConstraint(constraint)}${
        constraint.field === 'title' ? titleRule : ''
      }`,
      mustHave: true,
      weight: 1,
    })),
    ...spec.soft.map((constraint, index) => ({
      key: `soft_${index}_${constraint.field}`,
      description: describeConstraint(constraint),
      mustHave: false,
      weight: constraint.weight ?? 1,
    })),
    ...spec.exclusions.map((constraint, index) => ({
      key: `exclude_${index}_${constraint.field}`,
      description: `Passes when this does NOT apply. ${describeConstraint(constraint)}`,
      mustHave: true,
      weight: 1,
    })),
  ];
};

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
// company fits asks it the same way: run_sourcing_query and the per-tool
// search path (the brief's requirement), find_people_by_company and
// fetch_linkedin_profiles (a target company and role), the Bright Data
// natural-language search (the planner's relevance criteria). It also
// decides when two rows are the same person. A batch the model fails on is
// skipped: nobody is rejected, flagged or merged on a guess.
@Injectable()
export class SourcingJudgeService {
  private readonly logger = new Logger(SourcingJudgeService.name);

  constructor(private readonly judgeService: JudgeService) {}

  // Search rows against the brief's requirement, keyed by OutreachRow.key
  async judgeRows({
    entity,
    rows,
    spec,
    request,
    stage,
  }: {
    entity: OutreachEntity;
    rows: OutreachRow[];
    spec: SourcingSpec;
    request?: string;
    // Rows that carry a full profile (a Naukri Hiring Excel row) are judged
    // at the profile stage
    stage?: 'snapshot' | 'profile';
  }): Promise<Map<string, SourcingJudgement>> {
    return this.judge({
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
  async judge({
    entity,
    subjects,
    spec,
    target,
    criteria,
    checkFake = isDefined(target),
    request,
    stage,
  }: {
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
  }): Promise<Map<string, SourcingJudgement>> {
    const judgements = new Map<string, SourcingJudgement>();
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
    const withFake = checkFake && entity === 'people';
    const asked = [
      ...scored,
      ...userCriteria.map(userCriterionOf),
      ...(withFake ? [FAKE_CRITERION] : []),
    ];

    if (subjects.length === 0 || scored.length === 0) {
      return judgements;
    }

    const threshold = getFitmentThreshold();

    try {
      const { results } = await this.judgeService.judgeStage(
        subjects.map(toJudgedRecord),
        {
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
        },
      );

      for (const subject of subjects) {
        const result = results.get(subject.id);

        if (!isDefined(result)) {
          continue;
        }

        judgements.set(
          subject.id,
          this.toJudgement(
            result,
            subject,
            scored,
            userCriteria,
            target,
            stage,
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

  // Rows the model says are the same person, as duplicate id -> kept id. Only
  // pairs that could plausibly be one person are asked about.
  async findDuplicates({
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
    stage?: FitmentStage,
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

    return {
      ...result,
      ...fitment,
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
