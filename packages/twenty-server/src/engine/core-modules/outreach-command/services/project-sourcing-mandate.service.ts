import { Injectable, Logger } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';

import {
  parseOutreachConfig,
  parseSourcingMandate,
  type SourcingMandate,
} from 'twenty-shared/arx';
import { DataSource } from 'typeorm';

import { GlobalWorkspaceOrmManager } from 'src/engine/twenty-orm/global-workspace-datasource/global-workspace-orm.manager';
import { buildSystemAuthContext } from 'src/engine/twenty-orm/utils/build-system-auth-context.util';
import { getWorkspaceSchemaName } from 'src/engine/workspace-datasource/utils/get-workspace-schema-name.util';

type ProjectRecord = {
  id: string;
  outreachConfig?: Record<string, unknown> | null;
};

// Who a project is sourcing for, kept on project.outreachConfig.sourcingMandate
// next to fitmentRubric and hiringPlan.
//
// The People tab and its verdicts are per project, so the requirement they
// are judged against is too. Each thread's brief in the ledger keeps only its
// run plan and the history of mandate changes.
@Injectable()
export class ProjectSourcingMandateService {
  private readonly logger = new Logger(ProjectSourcingMandateService.name);

  constructor(
    private readonly globalWorkspaceOrmManager: GlobalWorkspaceOrmManager,
    @InjectDataSource()
    private readonly dataSource: DataSource,
  ) {}

  async read(
    workspaceId: string,
    projectId: string,
  ): Promise<SourcingMandate | null> {
    try {
      const rows: Array<{ outreachConfig: unknown }> =
        await this.dataSource.query(
          `SELECT "outreachConfig" FROM "${getWorkspaceSchemaName(workspaceId)}"."_project"
           WHERE id = $1 AND "deletedAt" IS NULL LIMIT 1`,
          [projectId],
        );

      return (
        parseOutreachConfig(rows[0]?.outreachConfig)?.sourcingMandate ?? null
      );
    } catch (error) {
      // A project that cannot be read falls back to the thread's brief
      this.logger.warn(
        `Could not read the sourcing mandate for project ${projectId}: ${error instanceof Error ? error.message : String(error)}`,
      );

      return null;
    }
  }

  // Other outreachConfig keys are spread through untouched: some
  // (memberAssignment) are not in the parser and would be lost
  async save({
    workspaceId,
    projectId,
    mandate,
  }: {
    workspaceId: string;
    projectId: string;
    mandate: SourcingMandate;
  }): Promise<SourcingMandate | null> {
    const parsed = parseSourcingMandate(mandate);

    if (parsed === null) {
      return null;
    }

    try {
      let saved = false;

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
              sourcingMandate: parsed,
              updatedAt: new Date().toISOString(),
            },
          });
          saved = true;
        },
        buildSystemAuthContext(workspaceId),
      );

      return saved ? parsed : null;
    } catch (error) {
      this.logger.warn(
        `Could not save the sourcing mandate for project ${projectId}: ${error instanceof Error ? error.message : String(error)}`,
      );

      return null;
    }
  }
}
