import { Injectable, Logger } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';

import {
  type FitmentCriterion,
  type FitmentRubric,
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

// The criteria a project scores candidates against, kept on
// project.outreachConfig.fitmentRubric next to hiringPlan and screeningPlan.
//
// The sourcing ledger holds the brief that produced a rubric, but it is a Redis
// cache with a 30-day TTL. A candidate can be in conversation for longer than
// that, and a re-score at the CV or conversation stage must use the same
// criteria that scored the snapshot, so the rubric is copied onto the project.
@Injectable()
export class ProjectFitmentRubricService {
  private readonly logger = new Logger(ProjectFitmentRubricService.name);

  constructor(
    private readonly globalWorkspaceOrmManager: GlobalWorkspaceOrmManager,
    @InjectDataSource()
    private readonly dataSource: DataSource,
  ) {}

  async read(
    workspaceId: string,
    projectId: string,
  ): Promise<FitmentRubric | null> {
    const rows: Array<{ outreachConfig: unknown }> =
      await this.dataSource.query(
        `SELECT "outreachConfig" FROM "${getWorkspaceSchemaName(workspaceId)}"."_project"
         WHERE id = $1 AND "deletedAt" IS NULL LIMIT 1`,
        [projectId],
      );

    return parseOutreachConfig(rows[0]?.outreachConfig)?.fitmentRubric ?? null;
  }

  // Other outreachConfig keys are spread through untouched: some
  // (memberAssignment) are not in the parser and would be lost
  async save({
    workspaceId,
    projectId,
    criteria,
    threshold,
  }: {
    workspaceId: string;
    projectId: string;
    criteria: FitmentCriterion[];
    threshold: number;
  }): Promise<FitmentRubric | null> {
    if (criteria.length === 0) {
      return null;
    }

    const rubric: FitmentRubric = {
      criteria,
      threshold,
      updatedAt: new Date().toISOString(),
    };

    try {
      await this.globalWorkspaceOrmManager.executeInWorkspaceContext(
        async () => {
          const repository =
            await this.globalWorkspaceOrmManager.getRepository<ProjectRecord>(
              workspaceId,
              'project',
              { shouldBypassPermissionChecks: true },
            );
          const project = await repository.findOne({
            where: { id: projectId },
          });

          if (!project) {
            return;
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
              fitmentRubric: rubric,
              updatedAt: new Date().toISOString(),
            },
          });
        },
        buildSystemAuthContext(workspaceId),
      );
    } catch (error) {
      // A rubric that cannot be saved must not fail the scoring run that
      // produced it; the re-score simply has nothing to read later
      this.logger.warn(
        `Could not save the fitment rubric for project ${projectId}: ${error instanceof Error ? error.message : String(error)}`,
      );

      return null;
    }

    return rubric;
  }
}
