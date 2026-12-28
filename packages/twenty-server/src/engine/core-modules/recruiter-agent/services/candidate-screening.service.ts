import { Injectable, Logger } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';

import {
  type CandidateScreeningAnswer,
  mergeCandidateFlags,
  parseCandidateFlags,
  type FitmentVerdict,
  isFitmentVerdict,
  type ScreeningPlan,
  screeningQuestionKey,
} from 'twenty-shared/arx';
import { normalizeOtherFields, toOtherFieldsKey } from 'twenty-shared/utils';
import { DataSource } from 'typeorm';

import {
  FITMENT_OUTCOME_KEY,
  FITMENT_STAGE_KEY,
} from 'src/engine/core-modules/judge/fitment-keys.util';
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
};

export type CandidateScreeningState = {
  plan: ScreeningPlan | null;
  answers: CandidateScreeningAnswer[];
  // The model's last verdict on the answers, or null before there is one
  outcome: FitmentVerdict | null;
};

// What is still open on the list, so the chat knows whether to carry on
export type SavedScreeningAnswer = { openQuestions: string[] };

// Every fitment writer shares these keys, so the outcome is the screening's
// only while the conversation was the last thing judged
const conversationOutcomeOf = (
  otherFields: Record<string, unknown> | null | undefined,
): FitmentVerdict | null => {
  const fields = normalizeOtherFields(otherFields);
  const outcome = fields[toOtherFieldsKey(FITMENT_OUTCOME_KEY)];

  return fields[toOtherFieldsKey(FITMENT_STAGE_KEY)] === 'conversation' &&
    isFitmentVerdict(outcome)
    ? outcome
    : null;
};

// The screening list as it applies to one candidate: their own questions when
// the main agent wrote some, else the role's.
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

    return (
      parseCandidateFlags(candidate.candidateFlags)?.screeningPlan ??
      (await this.screeningPlanService.getPlan(
        workspaceId,
        candidate.projectId,
      ))
    );
  }

  async setPlanForCandidate({
    workspaceId,
    candidateId,
    plan,
  }: {
    workspaceId: string;
    candidateId: string;
    plan: ScreeningPlan;
  }): Promise<void> {
    const candidate = await this.findCandidate(workspaceId, candidateId);

    if (!candidate) {
      throw new Error(`Candidate ${candidateId} not found`);
    }

    await this.updateFlags(workspaceId, candidate, { screeningPlan: plan });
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
      outcome: conversationOutcomeOf(candidate?.otherFields),
    };
  }

  // Saves one answer under its question. An answer to something that is not on
  // the list is kept under the question as asked. Nothing is judged until the
  // whole list is answered; then one judgement reads everything we hold.
  async saveAnswer({
    workspaceId,
    candidateId,
    question,
    answer,
  }: {
    workspaceId: string;
    candidateId: string;
    question: string;
    answer: string;
  }): Promise<SavedScreeningAnswer | null> {
    const candidate = await this.findCandidate(workspaceId, candidateId);
    const key = screeningQuestionKey(question);

    if (!candidate || !key) {
      return null;
    }

    const plan = await this.getPlanForCandidate({ workspaceId, candidateId });
    const questionId =
      plan?.questions.find(
        ({ id, text }) =>
          id === question.trim() || screeningQuestionKey(text) === key,
      )?.id ?? key;
    const saved =
      parseCandidateFlags(candidate.candidateFlags)?.screeningAnswers ?? [];
    const answers: CandidateScreeningAnswer[] = [
      ...saved.filter((item) => item.questionId !== questionId),
      { questionId, answer, recordedAt: new Date().toISOString() },
    ];

    await this.updateFlags(
      workspaceId,
      candidate,
      { screeningAnswers: answers },
      { [questionId]: answer },
    );

    const answeredIds = new Set(answers.map((item) => item.questionId));
    const openQuestions = (plan?.questions ?? [])
      .filter(({ id }) => !answeredIds.has(id))
      .map(({ text }) => text);

    if (plan && openQuestions.length === 0 && candidate.projectId) {
      await this.candidateFitmentService
        .rescoreCandidate({
          workspaceId,
          projectId: candidate.projectId,
          candidateId,
        })
        .catch((error: unknown) =>
          this.logger.warn(
            `Judging after screening failed for ${candidateId}: ${error instanceof Error ? error.message : String(error)}`,
          ),
        );
    }

    return { openQuestions };
  }

  private async findCandidate(
    workspaceId: string,
    candidateId: string,
  ): Promise<CandidateRecord | null> {
    const schema = getWorkspaceSchemaName(workspaceId);

    const rows: CandidateRecord[] = await this.dataSource.query(
      `SELECT id, name, "projectId", "candConversationStatus", "candidateFlags",
              "otherFields"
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
        ...(otherFields ? { otherFields } : {}),
      } as Parameters<typeof repository.update>[1]);
      candidate.candidateFlags = merged;
    }, buildSystemAuthContext(workspaceId));
  }
}
