import { Injectable, Logger, Optional } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';

import {
  type CandidateScreeningAnswer,
  type FitmentCriterion,
  type FitmentStage,
  type FitmentVerdict,
  getCandidateConversationStatusDefinition,
  normalizeFitmentScore,
  parseCandidateFlags,
  scoreScreeningAnswers,
  toFitmentPercent,
  type ScreeningPlan,
  type ScreeningResult,
} from 'twenty-shared/arx';
import { isDefined } from 'twenty-shared/utils';
import { DataSource } from 'typeorm';

import { CandidateDataService } from 'src/engine/core-modules/candidate-sourcing/services/candidate-data.service';
import { type FitmentResult } from 'src/engine/core-modules/judge/fitment-score.util';
import { JudgeService } from 'src/engine/core-modules/judge/judge.service';
import { OutreachTabService } from 'src/engine/core-modules/outreach-command/services/outreach-tab.service';
import { ProjectFitmentRubricService } from 'src/engine/core-modules/recruiter-agent/services/project-fitment-rubric.service';
import { RecruiterApiTokenService } from 'src/engine/core-modules/recruiter-agent/services/recruiter-api-token.service';
import { ScreeningPlanService } from 'src/engine/core-modules/recruiter-agent/services/screening-plan.service';
import { getWorkspaceSchemaName } from 'src/engine/workspace-datasource/utils/get-workspace-schema-name.util';

// The keys a re-score writes. fitmentStage and fitmentScoredAt let a reader
// tell a snapshot score from a conversation score, and
// fitmentPreviousOutcome lets the news line say what moved.
export const FITMENT_STAGE_KEY = 'fitmentStage';
export const FITMENT_SCORED_AT_KEY = 'fitmentScoredAt';
export const FITMENT_PREVIOUS_OUTCOME_KEY = 'fitmentPreviousOutcome';
// Which evidence produced the score: the sourcing profile, or the candidate's
// own screening answers. The shortlist says which one it ranked on.
export const FITMENT_BASIS_KEY = 'fitmentBasis';

type CandidateRecord = {
  id: string;
  name?: string | null;
  projectId?: string | null;
  candConversationStatus?: string | null;
  candidateFlags?: unknown;
  otherFields?: Record<string, unknown> | null;
};

// A scored result plus the one-line reason the row shows
type ScoredFitment = FitmentResult & { reason: string };

export type FitmentRescoreResult = {
  scored: boolean;
  // Why nothing was scored, when scored is false
  reason?: string;
  previous?: FitmentResult;
  next?: FitmentResult;
  // The stage the new score was taken at
  stage?: FitmentStage;
};

// One place that turns the evidence we already hold into the fitment keys.
//
// Two paths, because the evidence differs:
// - conversation: the screening plan already scores every answer 0-2
//   (scoreScreeningAnswers), so this is deterministic and free. It is the path
//   that makes screening answers move fitment.
// - cv / profile: the judge reads the evidence against the project rubric.
//
// A re-score is an enrichment, never a gate: a failed model call leaves the
// previous score in place and logs, exactly like SourcingJudgeService.judge.
@Injectable()
export class CandidateFitmentService {
  private readonly logger = new Logger(CandidateFitmentService.name);

  constructor(
    private readonly projectFitmentRubricService: ProjectFitmentRubricService,
    private readonly screeningPlanService: ScreeningPlanService,
    private readonly outreachTabService: OutreachTabService,
    private readonly recruiterApiTokenService: RecruiterApiTokenService,
    @InjectDataSource()
    private readonly dataSource: DataSource,
    @Optional()
    private readonly judgeService?: JudgeService,
    @Optional()
    private readonly candidateDataService?: CandidateDataService,
  ) {}

  async rescoreCandidate({
    workspaceId,
    projectId,
    candidateId,
    stage,
  }: {
    workspaceId: string;
    projectId: string;
    candidateId: string;
    stage: FitmentStage;
  }): Promise<FitmentRescoreResult> {
    const candidate = await this.findCandidate(workspaceId, candidateId);

    if (!candidate) {
      return { scored: false, reason: 'candidate_not_found' };
    }

    const previous = this.readPreviousResult(candidate.otherFields);

    const next =
      stage === 'conversation'
        ? await this.scoreConversation({ workspaceId, projectId, candidate })
        : await this.scoreWithJudge({
            workspaceId,
            projectId,
            candidate,
            stage,
          });

    if (!isDefined(next)) {
      return { scored: false, reason: 'no_evidence', previous };
    }

    await this.writeResult({
      workspaceId,
      projectId,
      candidateId,
      result: next,
      stage,
      previous,
    });

    return { scored: true, previous, next, stage };
  }

  // A terminal conversation status is a fact, not a judgement: the candidate
  // said no, or the salary is out of range. It fails fitment whatever the
  // score, with no model call.
  async failForTerminalStatus({
    workspaceId,
    projectId,
    candidateId,
    status,
  }: {
    workspaceId: string;
    projectId: string;
    candidateId: string;
    status: string;
  }): Promise<FitmentRescoreResult> {
    const candidate = await this.findCandidate(workspaceId, candidateId);

    if (!candidate) {
      return { scored: false, reason: 'candidate_not_found' };
    }

    const definition = getCandidateConversationStatusDefinition(status);

    if (!definition?.isTerminal) {
      return { scored: false, reason: 'not_terminal' };
    }

    const previous = this.readPreviousResult(candidate.otherFields);
    const next: ScoredFitment = {
      score: 0,
      outcome: 'fail',
      threshold: previous?.threshold ?? 0.5,
      failedMustHaves: [],
      unknownKeys: [],
      reason: `Closed: ${definition.label}`,
    };

    await this.writeResult({
      workspaceId,
      projectId,
      candidateId,
      result: next,
      stage: 'conversation',
      previous,
    });

    return { scored: true, previous, next, stage: 'conversation' };
  }

  // The screening plan already scored every answer, so the conversation stage
  // needs no model call. An incomplete plan is unknown, not a fail: the chat
  // can carry on.
  private async scoreConversation({
    workspaceId,
    projectId,
    candidate,
  }: {
    workspaceId: string;
    projectId: string;
    candidate: CandidateRecord;
  }): Promise<ScoredFitment | null> {
    const flags = parseCandidateFlags(candidate.candidateFlags);
    const answers: CandidateScreeningAnswer[] = flags?.screeningAnswers ?? [];

    if (answers.length === 0) {
      return null;
    }

    const plan = await this.resolveScreeningPlan({
      workspaceId,
      projectId,
      candidate,
    });

    if (!plan) {
      return null;
    }

    const screening = scoreScreeningAnswers({ plan, answers });
    const outcome: FitmentVerdict =
      screening.outcome === 'pass'
        ? 'pass'
        : screening.outcome === 'fail'
          ? 'fail'
          : 'unknown';

    return {
      score: screening.maxScore > 0 ? screening.total / screening.maxScore : 0,
      outcome,
      threshold:
        screening.maxScore > 0 ? screening.passScore / screening.maxScore : 0.5,
      failedMustHaves: screening.disqualifiedBy.map(
        (questionId) =>
          plan.questions.find((question) => question.id === questionId)
            ?.tests ?? questionId,
      ),
      unknownKeys: screening.unanswered,
      reason: this.describeScreening(screening, plan),
    };
  }

  private async resolveScreeningPlan({
    workspaceId,
    projectId,
    candidate,
  }: {
    workspaceId: string;
    projectId: string;
    candidate: CandidateRecord;
  }): Promise<ScreeningPlan | null> {
    const flags = parseCandidateFlags(candidate.candidateFlags);

    // A per_candidate plan is stored on the candidate; the project plan is the
    // fallback for static and per_project modes
    if (flags?.screeningPlan) {
      return flags.screeningPlan;
    }

    return this.screeningPlanService.getPlan(workspaceId, projectId);
  }

  private describeScreening(
    screening: ScreeningResult,
    plan: ScreeningPlan,
  ): string {
    const percent = `${screening.total} of ${screening.maxScore}`;

    if (screening.disqualifiedBy.length > 0) {
      const labels = screening.disqualifiedBy.map(
        (questionId) =>
          plan.questions.find((question) => question.id === questionId)
            ?.tests ?? questionId,
      );

      return `Disqualified at screening: ${labels.join('; ')} (${percent})`;
    }

    if (screening.unanswered.length > 0) {
      return `Screening incomplete: ${screening.unanswered.length} question(s) unanswered (${percent})`;
    }

    return screening.outcome === 'pass'
      ? `Passed screening (${percent}, pass mark ${screening.passScore})`
      : `Below the screening pass mark (${percent}, pass mark ${screening.passScore})`;
  }

  // The CV and profile stages read the project rubric and ask the judge. A
  // project with no rubric is not scored: inventing criteria would be worse
  // than leaving the snapshot score in place.
  private async scoreWithJudge({
    workspaceId,
    projectId,
    candidate,
    stage,
  }: {
    workspaceId: string;
    projectId: string;
    candidate: CandidateRecord;
    stage: FitmentStage;
  }): Promise<ScoredFitment | null> {
    if (!isDefined(this.judgeService)) {
      return null;
    }

    const rubric = await this.projectFitmentRubricService.read(
      workspaceId,
      projectId,
    );

    if (!rubric) {
      return null;
    }

    const evidence = await this.buildEvidence({
      workspaceId,
      candidate,
      stage,
    });

    if (!isDefined(evidence)) {
      return null;
    }

    const criteria: FitmentCriterion[] = rubric.criteria;

    try {
      const { results } = await this.judgeService.judgeStage(
        [{ id: candidate.id, ...evidence }],
        {
          name: `Fitment (${stage})`,
          subject: 'person',
          stage,
          criteria,
          threshold: rubric.threshold,
          metadataFields: Object.keys(evidence),
          batchSize: 1,
          concurrency: 1,
        },
      );

      const result = results.get(candidate.id);

      if (!isDefined(result)) {
        return null;
      }

      return {
        score: result.score,
        outcome: result.outcome,
        threshold: result.threshold,
        failedMustHaves: result.failedMustHaves,
        unknownKeys: result.unknownKeys,
        reason: result.reason,
      };
    } catch (error) {
      this.logger.warn(
        `Fitment re-score at ${stage} failed for candidate ${candidate.id}: ${error instanceof Error ? error.message : String(error)}`,
      );

      return null;
    }
  }

  private async buildEvidence({
    workspaceId,
    candidate,
    stage,
  }: {
    workspaceId: string;
    candidate: CandidateRecord;
    stage: FitmentStage;
  }): Promise<Record<string, unknown> | null> {
    const otherFields = candidate.otherFields ?? {};

    if (stage === 'profile') {
      const profile = otherFields.profile;

      return isDefined(profile) ? { profile } : null;
    }

    if (stage === 'cv') {
      const cvText = await this.readCvText({ workspaceId, candidate });

      return cvText ? { cv: cvText } : null;
    }

    return null;
  }

  private async readCvText({
    workspaceId,
    candidate,
  }: {
    workspaceId: string;
    candidate: CandidateRecord;
  }): Promise<string | null> {
    if (!isDefined(this.candidateDataService) || !candidate.projectId) {
      return null;
    }

    try {
      const apiToken = await this.recruiterApiTokenService.getToken({
        workspaceId,
      });

      if (!apiToken) {
        return null;
      }

      const [data] = await this.candidateDataService.fetchCandidatesForJob(
        candidate.projectId,
        [candidate.id],
        apiToken,
        { includeResumeText: true },
      );

      return data?.resume?.trim() ? data.resume : null;
    } catch (error) {
      this.logger.warn(
        `Could not read the CV for candidate ${candidate.id}: ${error instanceof Error ? error.message : String(error)}`,
      );

      return null;
    }
  }

  private async writeResult({
    workspaceId,
    projectId,
    candidateId,
    result,
    stage,
    previous,
  }: {
    workspaceId: string;
    projectId: string;
    candidateId: string;
    result: ScoredFitment;
    stage: FitmentStage;
    previous?: FitmentResult;
  }): Promise<void> {
    await this.outreachTabService.writeOtherFields({
      workspaceId,
      projectId,
      tab: 'people',
      valuesByRowId: new Map([
        [
          candidateId,
          {
            fitmentOutcome: result.outcome,
            fitmentScore: toFitmentPercent(result.score),
            fitmentReason: result.reason,
            [FITMENT_STAGE_KEY]: stage,
            [FITMENT_BASIS_KEY]:
              stage === 'conversation' ? 'screening' : 'sourcing',
            [FITMENT_SCORED_AT_KEY]: new Date().toISOString(),
            ...(isDefined(previous) && {
              [FITMENT_PREVIOUS_OUTCOME_KEY]: previous.outcome,
            }),
          },
        ],
      ]),
    });
  }

  private readPreviousResult(
    otherFields: Record<string, unknown> | null | undefined,
  ): FitmentResult | undefined {
    const outcome = otherFields?.fitmentOutcome;
    const score = normalizeFitmentScore(otherFields?.fitmentScore);

    if (
      (outcome !== 'pass' && outcome !== 'fail' && outcome !== 'unknown') ||
      !isDefined(score)
    ) {
      return undefined;
    }

    return {
      score: score / 100,
      outcome,
      threshold: 0.5,
      failedMustHaves: [],
      unknownKeys: [],
    };
  }

  private async findCandidate(
    workspaceId: string,
    candidateId: string,
  ): Promise<CandidateRecord | null> {
    const rows: CandidateRecord[] = await this.dataSource.query(
      `SELECT id, name, "projectId", "candConversationStatus", "candidateFlags", "otherFields"
       FROM "${getWorkspaceSchemaName(workspaceId)}"."_candidate"
       WHERE id = $1 AND "deletedAt" IS NULL LIMIT 1`,
      [candidateId],
    );

    return rows[0] ?? null;
  }
}
