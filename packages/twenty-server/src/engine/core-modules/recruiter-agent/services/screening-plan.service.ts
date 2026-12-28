import { Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';

import {
  parseOutreachConfig,
  parseScreeningPlan,
  resolveScreeningPlan,
  type ScreeningPlan,
  screeningPlanToChatQuestions,
} from 'twenty-shared/arx';
import { DataSource } from 'typeorm';

import { GlobalWorkspaceOrmManager } from 'src/engine/twenty-orm/global-workspace-datasource/global-workspace-orm.manager';
import { buildSystemAuthContext } from 'src/engine/twenty-orm/utils/build-system-auth-context.util';
import { getWorkspaceSchemaName } from 'src/engine/workspace-datasource/utils/get-workspace-schema-name.util';

export type AgentScreeningPlanInput = {
  successDefinition?: string;
  questions: Array<{
    text: string;
    tests?: string;
    disqualifyingAnswer?: string;
  }>;
  disqualifiers?: string[];
};

type ProjectRecord = {
  chatQuestions?: unknown;
  id: string;
  outreachConfig?: Record<string, unknown> | null;
};

// The questions a role's candidates are asked (screeningPlan.ts). The text
// lives in project.chatQuestions, the notes on each question in
// project.outreachConfig.screeningPlan.
@Injectable()
export class ScreeningPlanService {
  constructor(
    private readonly globalWorkspaceOrmManager: GlobalWorkspaceOrmManager,
    @InjectDataSource()
    private readonly dataSource: DataSource,
  ) {}

  async getPlan(
    workspaceId: string,
    projectId: string,
  ): Promise<ScreeningPlan | null> {
    const rows: Array<{
      outreachConfig: unknown;
      chatQuestions: unknown;
      jobLocation: string | null;
    }> = await this.dataSource.query(
      `SELECT "outreachConfig", "chatQuestions", "jobLocation" FROM "${getWorkspaceSchemaName(workspaceId)}"."_project"
       WHERE id = $1 AND "deletedAt" IS NULL LIMIT 1`,
      [projectId],
    );

    const plan = resolveScreeningPlan(
      parseOutreachConfig(rows[0]?.outreachConfig)?.screeningPlan,
      rows[0]?.chatQuestions,
    );

    return (
      plan && {
        ...plan,
        questions: plan.questions
          // An identity number is never collected in a chat
          .filter(({ text }) => !text.toLowerCase().includes('aadhaar'))
          .map((question) => ({
            ...question,
            text: question.text.replace(
              '{location}',
              rows[0]?.jobLocation ?? 'the job location',
            ),
          })),
      }
    );
  }

  // Other outreachConfig keys are spread through untouched: some
  // (memberAssignment) are not in the parser and would be lost
  async savePlan({
    workspaceId,
    projectId,
    plan,
  }: {
    workspaceId: string;
    projectId: string;
    plan: ScreeningPlan;
  }): Promise<void> {
    await this.globalWorkspaceOrmManager.executeInWorkspaceContext(async () => {
      const repository =
        await this.globalWorkspaceOrmManager.getRepository<ProjectRecord>(
          workspaceId,
          'project',
          { shouldBypassPermissionChecks: true },
        );
      const project = await repository.findOne({ where: { id: projectId } });

      if (!project) {
        throw new Error(`Project ${projectId} not found`);
      }

      const existing =
        project.outreachConfig &&
        typeof project.outreachConfig === 'object' &&
        !Array.isArray(project.outreachConfig)
          ? (project.outreachConfig as Record<string, unknown>)
          : { v: 1 };

      await repository.update(projectId, {
        outreachConfig: {
          ...existing,
          screeningPlan: plan,
          updatedAt: new Date().toISOString(),
        },
        chatQuestions: screeningPlanToChatQuestions(plan),
      });
    }, buildSystemAuthContext(workspaceId));
  }

  // The list as the recruiter edited it in the JD modal
  async saveRecruiterPlan({
    workspaceId,
    projectId,
    plan,
  }: {
    workspaceId: string;
    projectId: string;
    plan: ScreeningPlan;
  }): Promise<ScreeningPlan> {
    const saved: ScreeningPlan = {
      ...plan,
      v: 1,
      generatedBy: 'recruiter',
      generatedAt: new Date().toISOString(),
    };

    await this.savePlan({ workspaceId, projectId, plan: saved });

    return saved;
  }

  // The questions the main agent wrote for the role
  async saveAgentPlan({
    workspaceId,
    projectId,
    successDefinition,
    questions,
    disqualifiers,
  }: {
    workspaceId: string;
    projectId: string;
  } & AgentScreeningPlanInput): Promise<ScreeningPlan> {
    const plan = this.buildPlan({
      successDefinition,
      questions,
      disqualifiers,
    });

    await this.savePlan({ workspaceId, projectId, plan });

    return plan;
  }

  // Stable ids come from the question text, so an answer finds its question
  buildPlan({
    successDefinition,
    questions,
    disqualifiers,
  }: AgentScreeningPlanInput): ScreeningPlan {
    const plan = parseScreeningPlan({
      successDefinition,
      questions,
      disqualifiers,
      generatedAt: new Date().toISOString(),
      generatedBy: 'agent',
    });

    if (!plan) {
      throw new Error('A screening plan needs at least one question');
    }

    return plan;
  }
}
