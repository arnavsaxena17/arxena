import { Injectable, Logger, Optional } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';

import {
  type CandidateScreeningAnswer,
  type FitmentCriterion,
  type FitmentStage,
  normalizeFitmentScore,
  parseCandidateFlags,
  type ScreeningPlan,
} from 'twenty-shared/arx';
import { isDefined, toCanonicalOtherFieldsKey } from 'twenty-shared/utils';
import { DataSource } from 'typeorm';

import { CandidateDataService } from 'src/engine/core-modules/candidate-sourcing/services/candidate-data.service';
import { buildFitmentKeys } from 'src/engine/core-modules/judge/fitment-keys.util';
import {
  describeRankedReason,
  type FitmentRank,
  rankFitment,
  subscoresFromAnswers,
} from 'src/engine/core-modules/judge/fitment-ranking.util';
import { type FitmentResult } from 'src/engine/core-modules/judge/fitment-score.util';
import { JudgeService } from 'src/engine/core-modules/judge/judge.service';
import {
  scoringOfSpec,
  sourcingJudgeModel,
} from 'src/engine/core-modules/judge/sourcing-judge.service';
import { OutreachTabService } from 'src/engine/core-modules/outreach-command/services/outreach-tab.service';
import { ProjectSourcingMandateService } from 'src/engine/core-modules/outreach-command/services/project-sourcing-mandate.service';
import { ProjectFitmentRubricService } from 'src/engine/core-modules/recruiter-agent/services/project-fitment-rubric.service';
import { RecruiterApiTokenService } from 'src/engine/core-modules/recruiter-agent/services/recruiter-api-token.service';
import { ScreeningPlanService } from 'src/engine/core-modules/recruiter-agent/services/screening-plan.service';
import { describeNaukriFieldsForJudge } from 'src/engine/core-modules/tool/tools/save-naukri-profile-tool/naukri-draft-to-outreach-row.util';
import { getWorkspaceSchemaName } from 'src/engine/workspace-datasource/utils/get-workspace-schema-name.util';

type CandidateRecord = {
  id: string;
  name?: string | null;
  projectId?: string | null;
  candConversationStatus?: string | null;
  candidateFlags?: unknown;
  otherFields?: Record<string, unknown> | null;
};

// A scored result plus the one-line reason the row shows
type ScoredFitment = FitmentResult &
  Pick<FitmentRank, 'breakdown' | 'subscores'> & { reason: string };

export type FitmentRescoreResult = {
  scored: boolean;
  // Why nothing was scored, when scored is false
  reason?: string;
  previous?: FitmentResult;
  next?: ScoredFitment;
  // The stage the new score was taken at
  stage?: FitmentStage;
};

// What the answers add to the role's requirements. Only answered questions
// count: an open one is a question still to ask, not a gap in the candidate.
const buildAnswerCriteria = (
  plan: ScreeningPlan | null,
  answers: CandidateScreeningAnswer[],
): FitmentCriterion[] => {
  const answered = new Set(answers.map(({ questionId }) => questionId));
  const questions = (plan?.questions ?? []).filter(({ id }) =>
    answered.has(id),
  );

  return [
    ...questions.flatMap((question) =>
      question.disqualifyingAnswer
        ? [
            {
              key: `answer_${question.id}`,
              description: `Passes when the candidate's answer to "${question.text}" does not amount to: ${question.disqualifyingAnswer}`,
              mustHave: true,
              weight: 1,
            },
          ]
        : [],
    ),
    ...questions.flatMap((question) =>
      question.tests
        ? [
            {
              key: `shows_${question.id}`,
              description: `The answer to "${question.text}" shows: ${question.tests}`,
              mustHave: false,
              weight: 1,
            },
          ]
        : [],
    ),
    ...(plan?.disqualifiers ?? []).map((disqualifier, index) => ({
      key: `ruled_out_${index}`,
      description: `Passes unless something shown says this about the candidate: ${disqualifier}`,
      mustHave: true,
      weight: 1,
    })),
  ];
};

// Pay, location, years and last active from the listing the person was found
// on. A CV rarely has them and the ranking grades them. Saved candidates spell
// the keys in snake_case.
const describeListing = (
  otherFields: Record<string, unknown> | null | undefined,
): string =>
  describeNaukriFieldsForJudge(
    Object.fromEntries(
      Object.entries(otherFields ?? {}).map(([key, value]) => [
        toCanonicalOtherFieldsKey(key),
        value,
      ]),
    ),
  );

// One judgement over everything we hold on a candidate: the profile, the CV and
// what they said, against the role's requirements and the answers that rule
// someone out.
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
    private readonly projectSourcingMandateService: ProjectSourcingMandateService,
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
    requireCv = false,
  }: {
    workspaceId: string;
    projectId: string;
    candidateId: string;
    // Score nothing when the CV cannot be read
    requireCv?: boolean;
  }): Promise<FitmentRescoreResult> {
    const candidate = await this.findCandidate(workspaceId, candidateId);

    if (!candidate) {
      return { scored: false, reason: 'candidate_not_found' };
    }

    const previous = this.readPreviousResult(candidate.otherFields);

    const answers =
      parseCandidateFlags(candidate.candidateFlags)?.screeningAnswers ?? [];
    const profile = candidate.otherFields?.profile;
    const cv = await this.readCvText({ workspaceId, candidate });

    if (requireCv && !cv) {
      return { scored: false, reason: 'cv_not_readable', previous };
    }

    // The latest kind of evidence the judgement read
    const stage: FitmentStage =
      answers.length > 0 ? 'conversation' : cv ? 'cv' : 'profile';

    const next = await this.judge({
      workspaceId,
      projectId,
      candidate,
      stage,
      answers,
      evidence: {
        ...(isDefined(profile) && { profile }),
        ...(cv && { cv }),
      },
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

  private async judge({
    workspaceId,
    projectId,
    candidate,
    stage,
    answers,
    evidence,
  }: {
    workspaceId: string;
    projectId: string;
    candidate: CandidateRecord;
    stage: FitmentStage;
    answers: CandidateScreeningAnswer[];
    evidence: Record<string, unknown>;
  }): Promise<ScoredFitment | null> {
    if (!isDefined(this.judgeService)) {
      return null;
    }

    const plan =
      answers.length > 0
        ? (parseCandidateFlags(candidate.candidateFlags)?.screeningPlan ??
          (await this.screeningPlanService.getPlan(workspaceId, projectId)))
        : null;
    const rubric = await this.projectFitmentRubricService.read(
      workspaceId,
      projectId,
    );
    const mandate = await this.projectSourcingMandateService.read(
      workspaceId,
      projectId,
    );
    const scoring = scoringOfSpec(mandate ?? undefined);
    const model = sourcingJudgeModel();
    const criteria = [
      ...(rubric?.criteria ?? []),
      ...buildAnswerCriteria(plan, answers),
    ];
    const record: Record<string, unknown> = {
      ...evidence,
      ...(answers.length > 0 && {
        screeningAnswers: answers.map(({ questionId, answer }) => ({
          question:
            plan?.questions.find(({ id }) => id === questionId)?.text ??
            questionId,
          answer,
        })),
      }),
    };

    if (criteria.length === 0 || Object.keys(record).length === 0) {
      return null;
    }

    const listing = describeListing(candidate.otherFields);

    if (listing !== '') {
      record.listing = listing;
    }

    try {
      const { results } = await this.judgeService.judgeStage(
        [{ id: candidate.id, ...record }],
        {
          workspaceId,
          name: `Fitment (${stage})`,
          subject: 'person',
          stage,
          criteria,
          scoring,
          ...(isDefined(model) && { model }),
          ...(isDefined(mandate) && { request: mandate.who }),
          threshold: rubric?.threshold ?? 0.5,
          metadataFields: Object.keys(record),
          batchSize: 1,
          concurrency: 1,
        },
      );

      const result = results.get(candidate.id);

      if (!isDefined(result)) {
        return null;
      }

      const answersGiven = result.answers ?? {};
      const rank = rankFitment({
        result,
        subscores: subscoresFromAnswers(answersGiven, scoring),
        scoring,
      });

      return {
        ...rank,
        outcome: result.outcome,
        failedMustHaves: result.failedMustHaves,
        unknownKeys: result.unknownKeys,
        reason: describeRankedReason({
          reason: result.reason,
          outcome: result.outcome,
          answers: answersGiven,
        }),
      };
    } catch (error) {
      this.logger.warn(
        `Fitment judgement failed for candidate ${candidate.id}: ${error instanceof Error ? error.message : String(error)}`,
      );

      return null;
    }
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
          buildFitmentKeys({
            result,
            stage,
            reason: result.reason,
            breakdown: result.breakdown,
            subscores: result.subscores,
            ...(isDefined(previous) && { previousOutcome: previous.outcome }),
          }),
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
