import { Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';

import {
  computeHiringPlanStages,
  countHiringFunnelActuals,
  type HiringFunnelCandidate,
  type HiringPlan,
  type HiringPlanConversionRates,
  type HiringPlanStageKey,
  parseOutreachConfig,
} from 'twenty-shared/arx';
import { DataSource } from 'typeorm';

import { GlobalWorkspaceOrmManager } from 'src/engine/twenty-orm/global-workspace-datasource/global-workspace-orm.manager';
import { buildSystemAuthContext } from 'src/engine/twenty-orm/utils/build-system-auth-context.util';
import { getWorkspaceSchemaName } from 'src/engine/workspace-datasource/utils/get-workspace-schema-name.util';

type ProjectRecord = {
  id: string;
  outreachConfig?: Record<string, unknown> | null;
};

export type HiringPlanProgressStage = {
  key: HiringPlanStageKey;
  targetMin: number;
  targetMax: number;
  actual: number | null;
  // Actual against the low end of the target
  gap: number | null;
};

// The hiring funnel for a project (hiring-funnel skill). The plan lives in
// project.outreachConfig.hiringPlan; progress is counted from the candidates'
// conversation status, sharedAt, clientDecision and joining data.
@Injectable()
export class HiringPlanService {
  constructor(
    private readonly globalWorkspaceOrmManager: GlobalWorkspaceOrmManager,
    @InjectDataSource()
    private readonly dataSource: DataSource,
  ) {}

  buildPlan({
    hires,
    rates,
    assumptions,
    targetDate,
    existing,
  }: {
    hires: number;
    rates: HiringPlanConversionRates;
    assumptions: string[];
    targetDate?: string | null;
    existing?: HiringPlan | null;
  }): HiringPlan {
    const now = new Date().toISOString();

    return {
      v: 1,
      hires,
      targetDate: targetDate ?? null,
      stages: computeHiringPlanStages({ hires, rates }),
      assumptions,
      status: 'proposed',
      createdAt: existing?.createdAt ?? now,
      updatedAt: now,
    };
  }

  // Other outreachConfig keys are spread through untouched: some
  // (memberAssignment) are not in the parser and would be lost
  async savePlan({
    workspaceId,
    projectId,
    hiringPlan,
  }: {
    workspaceId: string;
    projectId: string;
    hiringPlan: HiringPlan;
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
          hiringPlan,
          updatedAt: new Date().toISOString(),
        },
      });
    }, buildSystemAuthContext(workspaceId));
  }

  async getPlan(
    workspaceId: string,
    projectId: string,
  ): Promise<HiringPlan | null> {
    const rows: Array<{ outreachConfig: unknown }> =
      await this.dataSource.query(
        `SELECT "outreachConfig" FROM "${getWorkspaceSchemaName(workspaceId)}"."_project"
       WHERE id = $1 AND "deletedAt" IS NULL LIMIT 1`,
        [projectId],
      );

    return parseOutreachConfig(rows[0]?.outreachConfig)?.hiringPlan ?? null;
  }

  async getProgress(
    workspaceId: string,
    projectId: string,
  ): Promise<{
    hiringPlan: HiringPlan | null;
    stages: HiringPlanProgressStage[];
    actuals: Record<HiringPlanStageKey, number | null>;
  }> {
    const hiringPlan = await this.getPlan(workspaceId, projectId);
    const candidates: HiringFunnelCandidate[] = await this.dataSource.query(
      `SELECT "candConversationStatus"::text AS "candConversationStatus",
              "sharedAt",
              "clientDecision"::text AS "clientDecision",
              ("otherFields" ->> 'fitmentStage' = 'conversation'
                AND "otherFields" ->> 'fitmentOutcome' = 'pass') AS "hasPassedScreening",
              (joining ->> 'joined') = 'true' AS "hasJoined"
       FROM "${getWorkspaceSchemaName(workspaceId)}"."_candidate"
       WHERE "projectId" = $1 AND "deletedAt" IS NULL`,
      [projectId],
    );
    const actuals = countHiringFunnelActuals(candidates);

    return {
      hiringPlan,
      actuals,
      stages: (hiringPlan?.stages ?? []).map((stage) => {
        const actual = actuals[stage.key];

        return {
          key: stage.key,
          targetMin: stage.targetMin,
          targetMax: stage.targetMax,
          actual,
          gap: actual === null ? null : actual - stage.targetMin,
        };
      }),
    };
  }
}
