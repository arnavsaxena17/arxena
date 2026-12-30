import { Injectable } from '@nestjs/common';

import {
  SOURCING_SCORE_BANDS,
  toFitmentPercent,
  type SourcingMandate,
} from 'twenty-shared/arx';
import { isDefined } from 'twenty-shared/utils';

import { fingerprintCriteria } from 'src/engine/core-modules/judge/criteria-fingerprint.util';
import {
  buildFitmentKeys,
  FITMENT_BREAKDOWN_KEY,
  FITMENT_CRITERIA_KEY,
  FITMENT_OUTCOME_KEY,
  FITMENT_PREVIOUS_OUTCOME_KEY,
  FITMENT_SCORE_KEY,
  FITMENT_STAGE_KEY,
  FITMENT_SUBSCORES_KEY,
} from 'src/engine/core-modules/judge/fitment-keys.util';
import {
  NOT_SCORED,
  parseSubscores,
  rankFitment,
} from 'src/engine/core-modules/judge/fitment-ranking.util';
import { type FitmentCriterion } from 'src/engine/core-modules/judge/fitment-score.util';
import { getFitmentThreshold } from 'src/engine/core-modules/judge/fitment-threshold.util';
import {
  buildSnapshotCriteriaFromSpec,
  EVIDENCE_MAX_CHARS,
  scoringOfSpec,
  SourcingJudgeService,
  toSourcingJudgeSubject,
  type SourcingJudgement,
  type SourcingJudgePreview,
  type SourcingJudgeSubject,
} from 'src/engine/core-modules/judge/sourcing-judge.service';
import { type OutreachRow } from 'src/engine/core-modules/outreach-command/rows/outreach-rows.types';
import {
  OutreachPeopleCacheService,
  type OutreachEphemeralPerson,
} from 'src/engine/core-modules/outreach-command/services/outreach-people-cache.service';
import { OutreachTabService } from 'src/engine/core-modules/outreach-command/services/outreach-tab.service';
import { ProjectSourcingMandateService } from 'src/engine/core-modules/outreach-command/services/project-sourcing-mandate.service';
import { SourcingLedgerService } from 'src/engine/core-modules/outreach-command/services/sourcing-ledger.service';
import {
  type OutreachJudgeChunkInput,
  type OutreachJudgeChunkResult,
  type OutreachJudgeRunner,
} from 'src/engine/core-modules/outreach-command/types/outreach-judge-runner.types';
import { compactPeople } from 'src/engine/core-modules/outreach-command/utils/merge-people.util';
import { normalizePersonName } from 'src/engine/core-modules/outreach-command/utils/person-identity.util';
import { latestBriefForThread } from 'src/engine/core-modules/outreach-command/utils/sourcing-ledger.util';
import {
  resolveJudgeRequest,
  resolveSourcingSpec,
  type SourcingSpec,
} from 'src/engine/core-modules/outreach-command/utils/sourcing-spec.util';
import { SourcingEnrichPassesService } from 'src/engine/core-modules/sourcing/enrich/sourcing-enrich-passes.service';
import {
  describePublicProfile,
  isFoundByLookup,
} from 'src/engine/core-modules/sourcing/target-hunt/public-profile-evidence.util';
import { isShuttingDown } from 'src/engine/core-modules/sourcing/utils/worker-shutdown.util';
import { personNamesRoughlyMatch } from 'src/engine/core-modules/tool/tools/find-people-by-company-tool/person-name-matching.util';
import { isNaukriRowFields } from 'src/engine/core-modules/tool/tools/save-naukri-profile-tool/naukri-draft-to-outreach-row.util';

export type RejudgeScope =
  | 'passes'
  | 'passes_and_unknown'
  | 'unjudged'
  | 'hunted'
  | 'all';
type JudgedStage = 'snapshot' | 'profile';
type Outcome = 'pass' | 'unknown' | 'fail' | 'unjudged';
type OutcomeCounts = Record<Outcome, number>;

// Verdicts are saved after each chunk, so a restart loses one chunk at most
const ROWS_PER_CHUNK = 160;
const LOST_SAMPLES = 5;
const MAX_DROPPED_LISTED = 60;
const MAX_NEW_PASSES_LISTED = 60;

export type RejudgeCheck = {
  mustHaves: string[];
  passes: number;
  currentPasses: number;
  // Judged under other must-haves, or before the criteria were recorded
  stale: OutcomeCounts;
  staleTotal: number;
  // Passed under the previous must-haves, not under these. Kept on the rows,
  // so it still answers "who dropped out" after a restart.
  // Passing and undecided rows with the same or a close name: often one
  // person under two employers
  possibleDuplicates: string[];
  droppedOut: { total: number; people: string[] };
};

type RejudgeInput = {
  workspaceId: string;
  projectId: string;
  threadId?: string;
  scope: RejudgeScope;
  // Judge exactly these rows, whatever their verdict, in place of the scope
  rowIds?: string[];
  // The cheap decision-model screen; off gives every row the model's reason
  screen?: boolean;
  // Rows that newly pass are saved to the CRM like a search's passes
  savePassesToCrm?: boolean;
  workspaceMemberId?: string;
  userId?: string;
};

export type RejudgeRun = {
  rejudged: number;
  notJudged: number;
  keptPass: number;
  newlyPassed: number;
  newlyPassedPeople: string[];
  lostPass: number;
  lostPassSamples: Array<{
    name: string;
    title: string;
    company: string;
    why: string;
  }>;
  remainingInScope: number;
  // Each judged row before and after, for a caller that shows the change
  changes: RejudgeChange[];
};

export type RejudgeVerdictView = {
  outcome: Outcome;
  score: number | null;
  breakdown?: string;
  reason?: string;
  stage?: string;
};

export type RejudgePreview = Omit<
  SourcingJudgePreview,
  'records' | 'systemPrompt' | 'stage'
> & {
  mandate: {
    // Where the requirement came from: the project, or this thread's brief
    // on a project that has no mandate yet
    source: 'project' | 'brief';
    who: string;
    version?: number;
    updatedAt?: string;
  };
  fingerprint: string;
  prompts: Array<{ stage: JudgedStage; systemPrompt: string }>;
  records: Array<
    SourcingJudgePreview['records'][number] & { stage: JudgedStage }
  >;
  // Selected rows the judge cannot read again: a CV or conversation verdict,
  // or a person who said no
  notJudgeable: string[];
};

export type RejudgeChange = {
  id: string;
  name: string;
  before: RejudgeVerdictView;
  after: RejudgeVerdictView;
};

const verdictViewOf = (row: OutreachEphemeralPerson): RejudgeVerdictView => {
  const score = Number(row.otherFields?.[FITMENT_SCORE_KEY]);

  return {
    outcome: outcomeOf(row),
    score: Number.isFinite(score) ? score : null,
    ...(text(row.otherFields?.[FITMENT_BREAKDOWN_KEY]) !== '' && {
      breakdown: text(row.otherFields?.[FITMENT_BREAKDOWN_KEY]),
    }),
    ...(text(row.otherFields?.fitmentReason) !== '' && {
      reason: text(row.otherFields?.fitmentReason),
    }),
    ...(text(row.otherFields?.[FITMENT_STAGE_KEY]) !== '' && {
      stage: text(row.otherFields?.[FITMENT_STAGE_KEY]),
    }),
  };
};

const text = (value: unknown): string =>
  typeof value === 'string' ? value.trim() : '';

// A stored reason opens with the full wording of each missed must-have, which
// is the same on every row
const withoutRuleText = (reason: string): string =>
  reason.split(/\(\d+%(?: against \d+%)?\)\.\s*/).at(-1) || reason;

const describeRow = (row: OutreachEphemeralPerson): string =>
  [row.name, row.title, row.companyName ?? '']
    .filter((part) => part !== '')
    .join(' | ');

const outcomeOf = (row: OutreachEphemeralPerson): Outcome => {
  const outcome = text(row.otherFields?.[FITMENT_OUTCOME_KEY]);

  return outcome === 'pass' || outcome === 'unknown' || outcome === 'fail'
    ? outcome
    : 'unjudged';
};

const stageOf = (row: OutreachEphemeralPerson): JudgedStage | undefined => {
  const stage = text(row.otherFields?.[FITMENT_STAGE_KEY]);

  // A public profile leaves jobs out: what it does not show stays undecided
  if (stage === 'profile' && isFoundByLookup(row.otherFields)) {
    return 'snapshot';
  }

  // A CV or conversation verdict rests on evidence the tab row does not hold
  return stage === '' || stage === 'snapshot'
    ? 'snapshot'
    : stage === 'profile'
      ? 'profile'
      : undefined;
};

// A person's own no stands whatever the criteria become
const isRejectedByPerson = (row: OutreachEphemeralPerson): boolean => {
  const by = (
    row.otherFields?.sourcingRejectedBy as { by?: string } | undefined
  )?.by;

  return by !== undefined && by !== 'judge';
};

const SCOPES: Record<RejudgeScope, Outcome[]> = {
  passes: ['pass'],
  passes_and_unknown: ['pass', 'unknown'],
  unjudged: ['unjudged'],
  hunted: ['pass', 'unknown', 'fail', 'unjudged'],
  all: ['pass', 'unknown', 'fail', 'unjudged'],
};

const toSubject = (row: OutreachEphemeralPerson): SourcingJudgeSubject => {
  const subject = toSourcingJudgeSubject({
    key: row.id,
    name: row.name,
    title: row.title || row.headline || '',
    companyName: row.companyName ?? '',
    location:
      text(row.otherFields?.locationName) || text(row.otherFields?.location),
    country: '',
    about: row.summary ?? '',
    otherFields: row.otherFields,
  } as OutreachRow);

  // A Naukri row's evidence already lists every field it holds
  if (isNaukriRowFields(row.otherFields)) {
    return subject;
  }

  return {
    ...subject,
    evidence: [describePublicProfile(row.otherFields), subject.evidence ?? '']
      .filter((part) => part !== '')
      .join(' '),
  };
};

// First, so a long profile cannot cut them off
const withAnswers = (
  subject: SourcingJudgeSubject,
  answers: Record<string, unknown> | undefined,
): SourcingJudgeSubject => {
  const facts = Object.entries(answers ?? {}).map(
    ([key, value]) =>
      `${key}: ${typeof value === 'object' ? JSON.stringify(value) : value}`,
  );

  if (facts.length === 0) {
    return subject;
  }

  const text = `Researched earlier ("unknown" means nothing was found, not that it is low): ${facts.join('; ')}\n`;

  return {
    ...subject,
    evidence: `${text}${subject.evidence ?? ''}`,
    evidenceMaxChars:
      (subject.evidenceMaxChars ?? EVIDENCE_MAX_CHARS) + text.length,
  };
};

const withVerdict = (
  row: OutreachEphemeralPerson,
  verdict: SourcingJudgement,
  stage: JudgedStage,
  criteriaFingerprint: string,
): OutreachEphemeralPerson => {
  const {
    sourcingStage: _sourcingStage,
    sourcingRejectedBy: _sourcingRejectedBy,
    ...otherFields
  } = row.otherFields ?? {};
  const previous = outcomeOf(row);

  return {
    ...row,
    otherFields: {
      ...otherFields,
      ...buildFitmentKeys({
        result: verdict,
        stage,
        reason: verdict.reason,
        criteriaFingerprint,
        ...(previous !== 'unjudged' && { previousOutcome: previous }),
        // Always set, or the row would count as outdated for ever
        breakdown: verdict.breakdown ?? NOT_SCORED,
        ...(verdict.subscores !== undefined && {
          subscores: verdict.subscores,
        }),
      }),
      ...(verdict.outcome === 'fail' && {
        sourcingStage: 'rejected',
        sourcingRejectedBy: {
          by: 'judge',
          flags: verdict.failedMustHaves,
          evidence: verdict.reason,
          at: new Date().toISOString(),
        },
      }),
    },
  };
};

// A fail from before the hybrid ranking can show up to 49, inside today's
// undecided band. Its verdict stands; only the number moves into the fail band.
const onCurrentScale = (
  row: OutreachEphemeralPerson,
): OutreachEphemeralPerson =>
  outcomeOf(row) === 'fail' &&
  stageOf(row) !== undefined &&
  row.otherFields?.[FITMENT_BREAKDOWN_KEY] === undefined
    ? {
        ...row,
        otherFields: {
          ...row.otherFields,
          [FITMENT_SCORE_KEY]: Math.min(
            Number(row.otherFields?.[FITMENT_SCORE_KEY] ?? 0),
            SOURCING_SCORE_BANDS.fail.max,
          ),
          [FITMENT_BREAKDOWN_KEY]: NOT_SCORED,
        },
      }
    : row;

// Rows keep the verdict they got when they were found. When the brief's
// must-haves change, those verdicts answer another question: this finds them
// and judges them again on the evidence the tab already holds.
@Injectable()
export class RejudgePeopleService implements OutreachJudgeRunner {
  constructor(
    private readonly sourcingLedgerService: SourcingLedgerService,
    private readonly outreachPeopleCacheService: OutreachPeopleCacheService,
    private readonly sourcingJudgeService: SourcingJudgeService,
    private readonly sourcingEnrichPassesService: SourcingEnrichPassesService,
    private readonly projectSourcingMandateService: ProjectSourcingMandateService,
    private readonly outreachTabService: OutreachTabService,
  ) {}

  async check(
    workspaceId: string,
    projectId: string,
    threadId: string | undefined,
  ): Promise<RejudgeCheck | undefined> {
    const criteria = await this.criteriaOf(workspaceId, projectId, threadId);

    if (!isDefined(criteria)) {
      return undefined;
    }

    const people = await this.peopleOf(workspaceId, projectId);
    const stale = this.staleRows(people, criteria.fingerprint);
    const counts: OutcomeCounts = { pass: 0, unknown: 0, fail: 0, unjudged: 0 };

    for (const row of stale) {
      counts[outcomeOf(row)] += 1;
    }

    const passing = people.filter((row) => outcomeOf(row) === 'pass');
    const passes = passing.length;
    // An undecided lead can be someone who already passes
    const open = people.filter((row) =>
      ['pass', 'unknown'].includes(outcomeOf(row)),
    );

    const dropped = people.filter(
      (row) =>
        row.otherFields?.[FITMENT_CRITERIA_KEY] === criteria.fingerprint &&
        row.otherFields?.[FITMENT_PREVIOUS_OUTCOME_KEY] === 'pass' &&
        outcomeOf(row) !== 'pass',
    );

    return {
      mustHaves: criteria.criteria
        .filter((criterion) => criterion.mustHave)
        .map((criterion) => criterion.description.split('\n')[0]),
      passes,
      currentPasses: passes - counts.pass,
      stale: counts,
      staleTotal: stale.length,
      possibleDuplicates: open
        .filter((row) =>
          open.some(
            (other) =>
              other !== row &&
              (normalizePersonName(other.name) ===
                normalizePersonName(row.name) ||
                personNamesRoughlyMatch(other.name, row.name)),
          ),
        )
        .map((row) => `${describeRow(row)} | ${outcomeOf(row)}`)
        .sort(),
      droppedOut: {
        total: dropped.length,
        people: dropped
          .slice(0, MAX_DROPPED_LISTED)
          .map((row) =>
            [
              row.name,
              row.title,
              row.companyName ?? '',
              `${outcomeOf(row)}: ${withoutRuleText(text(row.otherFields?.fitmentReason))}`,
            ]
              .filter((part) => part !== '')
              .join(' | '),
          ),
      },
    };
  }

  // One chunk of the AI column run's judge mode: these rows, whatever their
  // verdict
  async judgeChunk(
    input: OutreachJudgeChunkInput,
  ): Promise<OutreachJudgeChunkResult | undefined> {
    const run = await this.run({ ...input, scope: 'all' });

    return isDefined(run)
      ? {
          judged: run.rejudged,
          notJudged: run.notJudged,
          newlyPassed: run.newlyPassed,
          lostPass: run.lostPass,
          newlyPassedPeople: run.newlyPassedPeople,
        }
      : undefined;
  }

  // The rows a scope would judge, passes first, so a background run can take
  // them as a fixed list
  async rowIdsInScope(
    workspaceId: string,
    projectId: string,
    threadId: string | undefined,
    scope: RejudgeScope,
    options: { force?: boolean } = {},
  ): Promise<string[] | undefined> {
    const criteria = await this.criteriaOf(workspaceId, projectId, threadId);

    if (!isDefined(criteria)) {
      return undefined;
    }

    const everyone = await this.peopleOf(workspaceId, projectId);

    return this.wantedRows(
      everyone,
      criteria.fingerprint,
      scope,
      undefined,
      options.force === true,
    ).map((row) => row.id);
  }

  private wantedRows(
    everyone: OutreachEphemeralPerson[],
    fingerprint: string,
    scope: RejudgeScope,
    selected?: Set<string>,
    // Every row in the scope, including those already judged under these
    // must-haves: after their evidence changed, not the criteria
    force = false,
  ): OutreachEphemeralPerson[] {
    // A hand-picked selection is judged whatever its verdict and criteria
    const candidates = isDefined(selected)
      ? everyone.filter(
          (row) =>
            selected.has(row.id) &&
            stageOf(row) !== undefined &&
            !isRejectedByPerson(row),
        )
      : force
        ? everyone.filter(
            (row) =>
              stageOf(row) !== undefined &&
              !isRejectedByPerson(row) &&
              (scope !== 'hunted' || isFoundByLookup(row.otherFields)),
          )
        : scope === 'hunted'
          ? this.huntedRows(everyone, fingerprint)
          : this.staleRows(everyone, fingerprint);

    return (
      candidates
        .filter(
          (row) =>
            isDefined(selected) || SCOPES[scope].includes(outcomeOf(row)),
        )
        // Passes first: they are what gets counted and opened
        .sort(
          (left, right) =>
            SCOPES.all.indexOf(outcomeOf(left)) -
            SCOPES.all.indexOf(outcomeOf(right)),
        )
    );
  }

  // Judges chunk after chunk until the scope is done or the worker restarts
  async run(input: RejudgeInput): Promise<RejudgeRun | undefined> {
    let total: RejudgeRun | undefined;
    // Rows the model skipped are tried once per call, not over and over
    const tried = new Set<string>();

    do {
      const chunk = await this.runChunk(input, tried);

      if (!isDefined(chunk)) {
        return undefined;
      }

      total = isDefined(total)
        ? {
            rejudged: total.rejudged + chunk.rejudged,
            notJudged: total.notJudged + chunk.notJudged,
            keptPass: total.keptPass + chunk.keptPass,
            newlyPassed: total.newlyPassed + chunk.newlyPassed,
            newlyPassedPeople: [
              ...total.newlyPassedPeople,
              ...chunk.newlyPassedPeople,
            ].slice(0, MAX_NEW_PASSES_LISTED),
            lostPass: total.lostPass + chunk.lostPass,
            lostPassSamples: [
              ...total.lostPassSamples,
              ...chunk.lostPassSamples,
            ].slice(0, LOST_SAMPLES),
            remainingInScope: chunk.remainingInScope,
            changes: [...total.changes, ...chunk.changes],
          }
        : chunk;

      if (chunk.rejudged === 0) {
        break;
      }
    } while (total.remainingInScope > 0 && !isShuttingDown());

    return total;
  }

  private async runChunk(
    {
      workspaceId,
      projectId,
      threadId,
      scope,
      workspaceMemberId,
      userId,
      rowIds,
      screen,
      savePassesToCrm = true,
    }: RejudgeInput,
    tried: Set<string>,
  ): Promise<RejudgeRun | undefined> {
    const criteria = await this.criteriaOf(workspaceId, projectId, threadId);

    if (!isDefined(criteria)) {
      return undefined;
    }

    const everyone = await this.peopleOf(workspaceId, projectId);
    const selected = isDefined(rowIds) ? new Set(rowIds) : undefined;
    const wanted = this.wantedRows(
      everyone,
      criteria.fingerprint,
      scope,
      selected,
    );
    const batch = wanted
      .filter((row) => !tried.has(row.id))
      .slice(0, ROWS_PER_CHUNK);

    batch.forEach((row) => tried.add(row.id));
    const answers = await this.outreachTabService.getAiColumnAnswers(
      workspaceId,
      projectId,
      everyone,
    );
    const verdicts = new Map<
      string,
      { verdict: SourcingJudgement; stage: JudgedStage }
    >();

    for (const stage of ['snapshot', 'profile'] as const) {
      const judged = await this.sourcingJudgeService.judge({
        workspaceId,
        entity: 'people',
        subjects: batch
          .filter((row) => stageOf(row) === stage)
          .map((row) => withAnswers(toSubject(row), answers.get(row.id))),
        spec: criteria.spec,
        stage,
        ...(criteria.request !== undefined && { request: criteria.request }),
        ...(screen !== undefined && { screen }),
      });

      for (const [id, verdict] of judged) {
        verdicts.set(id, { verdict, stage });
      }
    }

    const lost: RejudgeRun['lostPassSamples'] = [];
    const newlyPassed: OutreachEphemeralPerson[] = [];
    const changes: RejudgeChange[] = [];
    let keptPass = 0;
    // Read again under the lock: a search or another chunk may have written
    // rows while the judge worked
    const updated =
      verdicts.size === 0
        ? everyone
        : await this.outreachPeopleCacheService.update(
            workspaceId,
            projectId,
            (people) => {
              const written: OutreachEphemeralPerson[] = [];
              const next = compactPeople(people).map((row) => {
                const judged = verdicts.get(row.id);

                if (!isDefined(judged)) {
                  return onCurrentScale(row);
                }

                const wasPass = outcomeOf(row) === 'pass';
                const isPass = judged.verdict.outcome === 'pass';

                if (wasPass && isPass) {
                  keptPass += 1;
                } else if (wasPass) {
                  lost.push({
                    name: row.name,
                    title: row.title,
                    company: row.companyName ?? '',
                    why: judged.verdict.reason,
                  });
                } else if (isPass) {
                  newlyPassed.push(row);
                }

                const after = withVerdict(
                  row,
                  judged.verdict,
                  judged.stage,
                  criteria.fingerprint,
                );

                written.push(after);
                changes.push({
                  id: row.id,
                  name: row.name,
                  before: verdictViewOf(row),
                  after: verdictViewOf(after),
                });

                return after;
              });

              return { people: next, writtenRows: written };
            },
          );

    if (verdicts.size > 0) {
      const outcomes = updated.map(outcomeOf);
      const count = (outcome: Outcome) =>
        outcomes.filter((value) => value === outcome).length;

      await this.sourcingLedgerService.append(workspaceId, projectId, {
        kind: 'score',
        at: new Date().toISOString(),
        stage: 'snapshot',
        column: 'rejudge',
        rows: batch.length,
        pass: count('pass'),
        unknown: count('unknown'),
        fail: count('fail'),
        failedRows: batch.length - verdicts.size,
        threshold: getFitmentThreshold(),
        costUsd: null,
        qualifiedDelta: newlyPassed.length - lost.length,
        ...(threadId !== undefined && { threadId }),
      });
    }

    // Saved to the CRM like a pass found by a search
    if (savePassesToCrm && newlyPassed.length > 0) {
      await this.sourcingEnrichPassesService.enqueue({
        workspaceId,
        projectId,
        rowKeys: newlyPassed.map((row) => row.id),
        ...(threadId !== undefined && { threadId }),
        ...(workspaceMemberId !== undefined && { workspaceMemberId }),
        ...(userId !== undefined && { userId }),
      });
    }

    return {
      rejudged: verdicts.size,
      notJudged: batch.length - verdicts.size,
      keptPass,
      newlyPassed: newlyPassed.length,
      newlyPassedPeople: newlyPassed
        .slice(0, MAX_NEW_PASSES_LISTED)
        .map(describeRow),
      lostPass: lost.length,
      lostPassSamples: lost.slice(0, LOST_SAMPLES),
      // Hunted rows that stay undecided are wanted again, but not in this call
      remainingInScope:
        scope === 'hunted' || isDefined(selected)
          ? wanted.filter((row) => !tried.has(row.id)).length
          : wanted.length - verdicts.size,
      changes,
    };
  }

  // What judging these rows would send, without calling a model: the
  // requirement, the scoring, the screen's questions, the judge's prompt per stage and each person's record
  async preview({
    workspaceId,
    projectId,
    threadId,
    rowIds,
    screen,
  }: {
    workspaceId: string;
    projectId: string;
    threadId?: string;
    rowIds: string[];
    screen?: boolean;
  }): Promise<RejudgePreview | undefined> {
    const criteria = await this.criteriaOf(workspaceId, projectId, threadId);

    if (!isDefined(criteria)) {
      return undefined;
    }

    const selected = new Set(rowIds);
    const everyone = await this.peopleOf(workspaceId, projectId);
    const rows = everyone.filter((row) => selected.has(row.id));
    const answers = await this.outreachTabService.getAiColumnAnswers(
      workspaceId,
      projectId,
      everyone,
    );
    const stages = (['snapshot', 'profile'] as const).filter((stage) =>
      rows.some((row) => stageOf(row) === stage),
    );
    const previews = stages.map((stage) => ({
      stage,
      preview: this.sourcingJudgeService.preview({
        workspaceId,
        entity: 'people',
        subjects: rows
          .filter((row) => stageOf(row) === stage)
          .map((row) => withAnswers(toSubject(row), answers.get(row.id))),
        spec: criteria.spec,
        stage,
        ...(criteria.request !== undefined && { request: criteria.request }),
        ...(screen !== undefined && { screen }),
      }),
    }));
    const base =
      previews[0]?.preview ??
      this.sourcingJudgeService.preview({
        workspaceId,
        entity: 'people',
        subjects: [],
        spec: criteria.spec,
        ...(criteria.request !== undefined && { request: criteria.request }),
        ...(screen !== undefined && { screen }),
      });

    return {
      mandate: {
        source: criteria.source,
        who: criteria.request ?? '',
        ...(criteria.mandate !== null && {
          version: criteria.mandate.version,
          updatedAt: criteria.mandate.updatedAt,
        }),
      },
      fingerprint: criteria.fingerprint,
      model: base.model,
      threshold: base.threshold,
      scoreBands: base.scoreBands,
      criteria: base.criteria,
      ...(base.scoring !== undefined && { scoring: base.scoring }),
      screen: base.screen,
      prompts: previews.map(({ stage, preview }) => ({
        stage,
        systemPrompt: preview.systemPrompt,
      })),
      records: previews.flatMap(({ stage, preview }) =>
        preview.records.map((record) => ({ ...record, stage })),
      ),
      notJudgeable: rowIds.filter(
        (id) =>
          !rows.some((row) => row.id === id && stageOf(row) !== undefined),
      ),
    };
  }

  // Re-ranks the rows already judged under the current must-haves from their
  // stored grades, with no model call: for a change to the scoring weights.
  // ungraded counts the rows with no grade for something now ranked on
  async rescore(
    workspaceId: string,
    projectId: string,
    threadId?: string,
  ): Promise<{ rescored: number; ungraded: number } | undefined> {
    const criteria = await this.criteriaOf(workspaceId, projectId, threadId);

    if (!isDefined(criteria)) {
      return undefined;
    }

    const scoring = scoringOfSpec(criteria.spec);
    let rescored = 0;
    let ungraded = 0;

    await this.outreachPeopleCacheService.update(
      workspaceId,
      projectId,
      (people) => {
        const written: OutreachEphemeralPerson[] = [];
        const next = people.map((row) => {
          const outcome = outcomeOf(row);

          if (
            (outcome !== 'pass' && outcome !== 'unknown') ||
            row.otherFields?.[FITMENT_CRITERIA_KEY] !== criteria.fingerprint ||
            row.otherFields?.[FITMENT_BREAKDOWN_KEY] === undefined
          ) {
            return row;
          }

          const subscores = parseSubscores(
            row.otherFields?.[FITMENT_SUBSCORES_KEY],
          );
          const rank = rankFitment({
            result: {
              outcome,
              score: 0,
              failedMustHaves: [],
              unknownKeys: [],
            },
            subscores,
            scoring,
          });
          const after = {
            ...row,
            otherFields: {
              ...row.otherFields,
              [FITMENT_SCORE_KEY]: toFitmentPercent(rank.score),
              [FITMENT_BREAKDOWN_KEY]: rank.breakdown,
            },
          };

          rescored += 1;
          ungraded += scoring.dimensions.some(
            ({ key }) => subscores[key] === undefined,
          )
            ? 1
            : 0;
          written.push(after);

          return after;
        });

        return { people: next, writtenRows: written };
      },
    );

    return { rescored, ungraded };
  }

  // An AI column rewrites a verdict without a mark, and a profile can be read
  // after one, so every hunted row short of a current pass is judged again
  private huntedRows(
    people: OutreachEphemeralPerson[],
    fingerprint: string,
  ): OutreachEphemeralPerson[] {
    return people.filter(
      (row) =>
        isFoundByLookup(row.otherFields) &&
        stageOf(row) !== undefined &&
        !isRejectedByPerson(row) &&
        (outcomeOf(row) !== 'pass' ||
          row.otherFields?.[FITMENT_CRITERIA_KEY] !== fingerprint),
    );
  }

  private staleRows(
    people: OutreachEphemeralPerson[],
    fingerprint: string,
  ): OutreachEphemeralPerson[] {
    return people.filter(
      (row) =>
        stageOf(row) !== undefined &&
        !isRejectedByPerson(row) &&
        (outcomeOf(row) === 'unjudged' ||
          row.otherFields?.[FITMENT_CRITERIA_KEY] !== fingerprint ||
          (outcomeOf(row) !== 'fail' &&
            row.otherFields?.[FITMENT_BREAKDOWN_KEY] === undefined)),
    );
  }

  private async peopleOf(
    workspaceId: string,
    projectId: string,
  ): Promise<OutreachEphemeralPerson[]> {
    // One row per person, or someone listed twice counts as two passes
    return compactPeople(
      (await this.outreachPeopleCacheService.get(workspaceId, projectId))
        ?.people ?? [],
    );
  }

  private async criteriaOf(
    workspaceId: string,
    projectId: string,
    threadId: string | undefined,
  ): Promise<
    | {
        spec: SourcingSpec;
        criteria: FitmentCriterion[];
        fingerprint: string;
        request: string | undefined;
        source: 'project' | 'brief';
        mandate: SourcingMandate | null;
      }
    | undefined
  > {
    // The tab is judged against the project's mandate; a project that has
    // none yet uses this thread's brief
    const mandate = await this.projectSourcingMandateService.read(
      workspaceId,
      projectId,
    );
    const brief = latestBriefForThread(
      await this.sourcingLedgerService.read(workspaceId, projectId),
      threadId,
    );

    if (!isDefined(brief) && mandate === null) {
      return undefined;
    }

    const spec = resolveSourcingSpec(brief, mandate);
    const criteria = buildSnapshotCriteriaFromSpec(spec, 'people');

    return criteria.some((criterion) => criterion.mustHave)
      ? {
          spec,
          criteria,
          fingerprint: fingerprintCriteria(criteria),
          request: resolveJudgeRequest(brief, mandate),
          source: mandate !== null ? 'project' : 'brief',
          mandate,
        }
      : undefined;
  }
}
