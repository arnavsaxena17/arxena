import { Injectable, Logger } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';

import { DataSource } from 'typeorm';

import { getWorkspaceSchemaName } from 'src/engine/workspace-datasource/utils/get-workspace-schema-name.util';

const MAX_OPEN_TASKS = 20;
const MAX_BRIEF_LENGTH = 2_000;

type ProjectRow = {
  id: string;
  name: string | null;
  searchName: string | null;
  jobCode: string | null;
  specificCriteria: string | null;
  talentConsiderations: string | null;
};

type OpenTaskRow = {
  id: string;
  title: string | null;
  dueAt: Date | null;
  status: string | null;
  assigneeId: string | null;
  createdBySource: string | null;
};

// Project facts for WhatsApp project threads (B3). Read with raw SQL because
// the turn runs outside a workspace ORM context.
@Injectable()
export class ProjectThreadContextService {
  private readonly logger = new Logger(ProjectThreadContextService.name);

  constructor(
    @InjectDataSource()
    private readonly dataSource: DataSource,
  ) {}

  async getThreadProjectId(threadId: string): Promise<string | null> {
    const rows: Array<{ projectId: string | null }> =
      await this.dataSource.query(
        `SELECT "projectId" FROM core."agentChatThread" WHERE id = $1 LIMIT 1`,
        [threadId],
      );

    return rows[0]?.projectId ?? null;
  }

  async buildProjectBrief(
    workspaceId: string,
    projectId: string,
  ): Promise<string> {
    const schema = getWorkspaceSchemaName(workspaceId);

    try {
      const projects: ProjectRow[] = await this.dataSource.query(
        `SELECT id, name, "searchName", "jobCode", "specificCriteria", "talentConsiderations"
         FROM "${schema}"."_project" WHERE id = $1 AND "deletedAt" IS NULL LIMIT 1`,
        [projectId],
      );

      const project = projects[0];

      if (!project) {
        return '';
      }

      const lines = [
        `This WhatsApp thread is about one project only: "${project.searchName ?? project.name ?? projectId}" (projectId: ${project.id}${project.jobCode ? `, jobCode: ${project.jobCode}` : ''}).`,
      ];

      if (project.specificCriteria) {
        lines.push(
          `Recruiter instructions saved on the project (specificCriteria):\n${truncate(project.specificCriteria)}`,
        );
      }

      if (project.talentConsiderations) {
        lines.push(
          `Talent considerations:\n${truncate(project.talentConsiderations)}`,
        );
      }

      const tasks = await this.findOpenTasks(schema, projectId);

      if (tasks.length > 0) {
        lines.push(
          'Open tasks on this project:\n' +
            tasks
              .map(
                (task) =>
                  `- ${task.title ?? '(untitled)'} [taskId: ${task.id}` +
                  `${task.dueAt ? `, due ${new Date(task.dueAt).toISOString()}` : ''}` +
                  `${task.createdBySource === 'AGENT' ? ', yours' : task.assigneeId ? `, assigned to ${task.assigneeId}` : ''}]`,
              )
              .join('\n'),
        );
      }

      return lines.join('\n\n');
    } catch (error) {
      // Missing context should degrade the reply, not fail the turn
      this.logger.warn(
        `Project brief failed for ${projectId}: ${error instanceof Error ? error.message : String(error)}`,
      );

      return '';
    }
  }

  private async findOpenTasks(
    schema: string,
    projectId: string,
  ): Promise<OpenTaskRow[]> {
    return this.dataSource.query(
      `SELECT DISTINCT t.id, t.title, t."dueAt", t.status, t."assigneeId", t."createdBySource"
       FROM "${schema}"."task" t
       JOIN "${schema}"."taskTarget" tt ON tt."taskId" = t.id AND tt."deletedAt" IS NULL
       WHERE tt."targetProjectId" = $1 AND t."deletedAt" IS NULL AND t.status <> 'DONE'
       ORDER BY t."dueAt" ASC NULLS LAST
       LIMIT ${MAX_OPEN_TASKS}`,
      [projectId],
    );
  }
}

const truncate = (text: string): string =>
  text.length > MAX_BRIEF_LENGTH ? `${text.slice(0, MAX_BRIEF_LENGTH)}…` : text;
