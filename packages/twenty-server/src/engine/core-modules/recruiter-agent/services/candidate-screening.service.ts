import { Injectable, Logger } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';

import {
  type CandidateConversationStatus,
  type CandidateScreeningAnswer,
  mergeCandidateFlags,
  parseCandidateFlags,
  scoreScreeningAnswers,
  type ScreeningPlan,
  type ScreeningResult,
} from 'twenty-shared/arx';
import { DataSource } from 'typeorm';

import { ScreeningPlanService } from 'src/engine/core-modules/recruiter-agent/services/screening-plan.service';
import { CandidateFitmentService } from 'src/engine/core-modules/recruiter-agent/services/candidate-fitment.service';
import { GlobalWorkspaceOrmManager } from 'src/engine/twenty-orm/global-workspace-datasource/global-workspace-orm.manager';
import { buildSystemAuthContext } from 'src/engine/twenty-orm/utils/build-system-auth-context.util';
import { getWorkspaceSchemaName } from 'src/engine/workspace-datasource/utils/get-workspace-schema-name.util';

type CandidateRecord = {
  id: string;
  name?: string | null;
  projectId?: string | null;
  candConversationStatus?: string | null;
  candidateFlags?: unknown;
  otherFields?: Record<string, unknown> | null;
  shortlistObj?: Record<string, unknown> | null;
};

export type CandidateScreeningState = {
  plan: ScreeningPlan | null;
  answers: CandidateScreeningAnswer[];
  result: ScreeningResult | null;
};

// The screening plan as it applies to one candidate. static and per_project
// plans are the project's; per_candidate plans are generated once from the
// project plan plus the candidate's CV and then stored on the candidate.
@Injectable()
export class CandidateScreeningService {
  private readonly logger = new Logger(CandidateScreeningService.name);

  constructor(
    private readonly screeningPlanService: ScreeningPlanService,
    private readonly candidateFitmentService: CandidateFitmentService,
    private readonly globalWorkspaceOrmManager: GlobalWorkspaceOrmManager,
    @InjectDataSource()
    private readonly dataSource: DataSource,
  ) {}

  async getPlanForCandidate({
    workspaceId,
    candidateId,
  }: {
    workspaceId: string;
    candidateId: string;
  }): Promise<ScreeningPlan | null> {
    const candidate = await this.findCandidate(workspaceId, candidateId);

    if (!candidate?.projectId) {
      return null;
    }

    const projectPlan = await this.screeningPlanService.getPlan(
      workspaceId,
      candidate.projectId,
    );

    if (!projectPlan) {
      return null;
    }

    if (projectPlan.mode !== 'per_candidate') {
      return projectPlan;
    }

    const stored = parseCandidateFlags(candidate.candidateFlags)?.screeningPlan;

    if (stored) {
      return stored;
    }

    // Generated once per candidate; a retry reads the stored plan instead of
    // paying for another generation. It is not saved on the project, so the
    // role's own plan and chatQuestions stay as they were.
    const generated = await this.screeningPlanService.generatePlan({
      workspaceId,
      projectId: candidate.projectId,
      mode: 'per_candidate',
      cvSummary: this.buildCvSummary(candidate),
      persist: false,
    });

    await this.updateFlags(workspaceId, candidate, {
      screeningPlan: generated,
    });

    return generated;
  }

  async getState({
    workspaceId,
    candidateId,
  }: {
    workspaceId: string;
    candidateId: string;
  }): Promise<CandidateScreeningState> {
    const candidate = await this.findCandidate(workspaceId, candidateId);
    const plan = await this.getPlanForCandidate({ workspaceId, candidateId });
    const answers =
      parseCandidateFlags(candidate?.candidateFlags)?.screeningAnswers ?? [];

    return {
      plan,
      answers,
      result: plan ? scoreScreeningAnswers({ plan, answers }) : null,
    };
  }

  // Records one answer: the text goes into otherFields under the question id
  // (so the existing question/answer pairing keeps working) and the score goes
  // into candidateFlags. The status moves only when the plan is complete.
  async recordAnswer({
    workspaceId,
    candidateId,
    questionId,
    answer,
    score,
  }: {
    workspaceId: string;
    candidateId: string;
    questionId: string;
    answer: string;
    score: number;
  }): Promise<{
    result: ScreeningResult | null;
    status: CandidateConversationStatus | null;
  }> {
    const candidate = await this.findCandidate(workspaceId, candidateId);

    if (!candidate) {
      return { result: null, status: null };
    }

    const plan = await this.getPlanForCandidate({ workspaceId, candidateId });

    if (!plan) {
      return { result: null, status: null };
    }

    const question = plan.questions.find((item) => item.id === questionId);

    if (!question) {
      this.logger.warn(
        `Candidate ${candidateId}: no screening question ${questionId} in the plan`,
      );

      return { result: null, status: null };
    }

    const flags = parseCandidateFlags(candidate.candidateFlags) ?? {};
    const recordedAt = new Date().toISOString();
    const answers: CandidateScreeningAnswer[] = [
      ...(flags.screeningAnswers ?? []).filter(
        (item) => item.questionId !== questionId,
      ),
      { questionId, score, answer, recordedAt },
    ];
    const result = scoreScreeningAnswers({ plan, answers });
    const status = this.resolveStatus(result);

    await this.updateFlags(
      workspaceId,
      candidate,
      { screeningAnswers: answers },
      status ?? undefined,
      { [questionId]: answer },
    );

    // Every answer re-scores fitment. The screening plan already scored it, so
    // this is deterministic and free: no model call, no interval guard.
    if (candidate.projectId) {
      await this.candidateFitmentService
        .rescoreCandidate({
          workspaceId,
          projectId: candidate.projectId,
          candidateId,
          stage: 'conversation',
        })
        .catch((error: unknown) => {
          this.logger.warn(
            `Fitment re-score after screening answer failed for ${candidateId}: ${error instanceof Error ? error.message : String(error)}`,
          );
        });
    }

    return { result, status };
  }

  // A disqualifier closes the conversation; a complete plan that passes moves
  // it to "screening complete". A complete plan that falls short is left for
  // the recruiter to judge, so a weak answer never silently rejects someone.
  private resolveStatus(
    result: ScreeningResult,
  ): CandidateConversationStatus | null {
    if (result.outcome === 'fail' && result.disqualifiedBy.length > 0) {
      return 'CANDIDATE_DECLINED_OPPORTUNITY';
    }

    if (result.outcome === 'pass') {
      return 'CONVERSATION_CLOSED_TO_BE_CONTACTED';
    }

    return null;
  }

  // The CV summary the per_candidate plan personalises from. shortlistObj is
  // already populated by the candidate data processor; the raw CV text is the
  // fallback when it is empty.
  private buildCvSummary(candidate: CandidateRecord): string | null {
    const shortlist = candidate.shortlistObj;

    if (shortlist && typeof shortlist === 'object') {
      const parts = [
        shortlist.currentJobTitle,
        shortlist.currentCompany,
        shortlist.yearsOfExperience
          ? `${shortlist.yearsOfExperience} years`
          : null,
        shortlist.currentRoleDescription,
        shortlist.functionsReportingTo,
        shortlist.educationalQualifications,
      ]
        .filter(
          (part): part is string =>
            typeof part === 'string' && part.trim().length > 0,
        )
        .map((part) => part.trim());

      if (parts.length > 0) {
        return parts.join(' · ');
      }
    }

    return null;
  }

  private async hasShortlistColumn(schema: string): Promise<boolean> {
    const rows: Array<{ exists: boolean }> = await this.dataSource.query(
      `SELECT EXISTS (
         SELECT 1 FROM information_schema.columns
         WHERE table_schema = $1 AND table_name = '_candidate'
           AND column_name = 'shortlistObj'
       ) AS exists`,
      [schema],
    );

    return rows[0]?.exists === true;
  }

  private async findCandidate(
    workspaceId: string,
    candidateId: string,
  ): Promise<CandidateRecord | null> {
    // shortlistObj is a workspace field, so a workspace that has not had it
    // added yet has no such column. Selecting it unconditionally fails the
    // whole read, which takes the lane state down with it.
    const schema = getWorkspaceSchemaName(workspaceId);
    const hasShortlistColumn = await this.hasShortlistColumn(schema);

    const rows: CandidateRecord[] = await this.dataSource.query(
      `SELECT id, name, "projectId", "candConversationStatus", "candidateFlags",
              "otherFields"${hasShortlistColumn ? ', "shortlistObj"' : ''}
       FROM "${schema}"."_candidate"
       WHERE id = $1 AND "deletedAt" IS NULL LIMIT 1`,
      [candidateId],
    );

    return rows[0] ?? null;
  }

  // Through the ORM so the update emits the candidate events the listeners
  // react to
  private async updateFlags(
    workspaceId: string,
    candidate: CandidateRecord,
    patch: Parameters<typeof mergeCandidateFlags>[1],
    conversationStatus?: CandidateConversationStatus,
    otherFieldsPatch?: Record<string, string>,
  ): Promise<void> {
    await this.globalWorkspaceOrmManager.executeInWorkspaceContext(async () => {
      const repository =
        await this.globalWorkspaceOrmManager.getRepository<CandidateRecord>(
          workspaceId,
          'candidate',
          { shouldBypassPermissionChecks: true },
        );
      const fresh = await repository.findOne({ where: { id: candidate.id } });
      const merged = mergeCandidateFlags(
        parseCandidateFlags(fresh?.candidateFlags ?? candidate.candidateFlags),
        patch,
      );
      const otherFields = otherFieldsPatch
        ? {
            ...(fresh?.otherFields ?? candidate.otherFields ?? {}),
            ...otherFieldsPatch,
          }
        : undefined;

      await repository.update(candidate.id, {
        candidateFlags: merged,
        ...(conversationStatus
          ? { candConversationStatus: conversationStatus }
          : {}),
        ...(otherFields ? { otherFields } : {}),
      } as Parameters<typeof repository.update>[1]);
      candidate.candidateFlags = merged;

      if (conversationStatus) {
        candidate.candConversationStatus = conversationStatus;
      }
    }, buildSystemAuthContext(workspaceId));
  }
}
