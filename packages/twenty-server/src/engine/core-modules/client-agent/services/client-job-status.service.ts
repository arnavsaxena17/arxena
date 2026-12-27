import { Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';

import { DataSource } from 'typeorm';

import { clientProjectScopeSql } from 'src/engine/core-modules/client-agent/utils/client-project-scope.util';
import { samePersonClientContactIdsSql } from 'src/engine/core-modules/client-agent/utils/same-person-client-contact-ids.util';
import { ClientAccessService } from 'src/engine/core-modules/client-agent/services/client-access.service';
import {
  type JobChoice,
  jobLabel,
  type JobStatusItem,
  type JobStatusProject,
  matchJobsByName,
  type ProjectStatus,
  resolveProjectStatus,
} from 'src/engine/core-modules/recruiter-agent/utils/job-status.util';
import { getWorkspaceSchemaName } from 'src/engine/workspace-datasource/utils/get-workspace-schema-name.util';

const MAX_SHARED_CANDIDATES = 50;
const MAX_ITEMS = 20;

export type ClientJobStatus = {
  job: {
    id: string;
    name: string;
    location: string | null;
    status: ProjectStatus;
  };
  sharedCandidates: {
    total: number;
    byDecision: Record<string, number>;
    // Absent when the contact may not view shortlists
    candidates?: Array<{
      candidateId: string;
      name: string | null;
      decision: string;
      feedback: string | null;
    }>;
  };
  notes: JobStatusItem[];
  withRecruiter: JobStatusItem[];
  // Open items labelled for the client that nobody on our side owns
  waitingOnYou: JobStatusItem[];
};

export type ClientJobStatusResult =
  | { kind: 'status'; status: ClientJobStatus }
  | {
      kind: 'choose';
      jobs: JobChoice[];
    }
  | { kind: 'not_found' };

type ProjectRow = JobStatusProject & { jobLocation: string | null };

// What a client may know about a job. Every query is limited to projects
// linked to the contact, shared candidates, and items labelled for the client,
// so nothing else is ever loaded.
@Injectable()
export class ClientJobStatusService {
  constructor(
    @InjectDataSource()
    private readonly dataSource: DataSource,
    private readonly clientAccessService: ClientAccessService,
  ) {}

  async getStatus({
    workspaceId,
    clientContactId,
    job,
    projectId,
    threadProjectId,
  }: {
    workspaceId: string;
    clientContactId: string | null;
    job?: string;
    projectId?: string;
    threadProjectId?: string;
  }): Promise<ClientJobStatusResult> {
    if (!clientContactId) {
      return { kind: 'not_found' };
    }

    const projects = await this.findLinkedProjects(
      workspaceId,
      clientContactId,
    );
    const matches = this.pickProjects({
      projects,
      job,
      projectId,
      threadProjectId,
    });

    if (matches.length === 0) {
      return { kind: 'not_found' };
    }

    if (matches.length > 1) {
      return {
        kind: 'choose',
        jobs: matches.map((project) => ({
          id: project.id,
          name: jobLabel(project),
          location: project.jobLocation,
          status: resolveProjectStatus(project),
        })),
      };
    }

    return {
      kind: 'status',
      status: await this.buildStatus(workspaceId, clientContactId, matches[0]),
    };
  }

  private pickProjects({
    projects,
    job,
    projectId,
    threadProjectId,
  }: {
    projects: ProjectRow[];
    job?: string;
    projectId?: string;
    threadProjectId?: string;
  }): ProjectRow[] {
    if (projectId) {
      return projects.filter((project) => project.id === projectId);
    }

    if (job?.trim()) {
      return matchJobsByName(projects, job);
    }

    // The desk thread passes the workspace's Desk project here, which is not
    // linked to the client and so falls through to the full list
    const threadProject = projects.find(
      (project) => project.id === threadProjectId,
    );

    return threadProject ? [threadProject] : projects;
  }

  private async findLinkedProjects(
    workspaceId: string,
    clientContactId: string,
  ): Promise<ProjectRow[]> {
    const schema = getWorkspaceSchemaName(workspaceId);

    return this.dataSource.query(
      `SELECT p.id, p.name, p."searchName", p."jobLocation",
              p."projectStatus"::text AS "projectStatus", p."isActive"
       FROM "${schema}"."_project" p
       WHERE p."deletedAt" IS NULL AND ${clientProjectScopeSql(schema, '$1')}
       ORDER BY p."isActive" DESC NULLS LAST, p."updatedAt" DESC
       LIMIT 100`,
      [clientContactId],
    );
  }

  private async buildStatus(
    workspaceId: string,
    clientContactId: string,
    project: ProjectRow,
  ): Promise<ClientJobStatus> {
    const access = await this.clientAccessService.getAccess({
      workspaceId,
      clientContactId,
    });
    const [byDecision, candidates, notes, tasks] = await Promise.all([
      this.countByDecision(workspaceId, project.id),
      access.canViewShortlists
        ? this.findSharedCandidates(workspaceId, project.id)
        : Promise.resolve(undefined),
      this.findClientNotes(workspaceId, project.id, clientContactId),
      this.findClientTasks(workspaceId, project.id, clientContactId),
    ]);
    const status = resolveProjectStatus(project);
    const toItem = ({
      isAssigned: _isAssigned,
      ...task
    }: JobStatusItem & { isAssigned: boolean }): JobStatusItem => task;

    return {
      job: {
        id: project.id,
        name: jobLabel(project),
        location: project.jobLocation,
        status,
      },
      sharedCandidates: {
        total: Object.values(byDecision).reduce((sum, count) => sum + count, 0),
        byDecision,
        ...(candidates ? { candidates } : {}),
      },
      notes,
      // A task somebody on our side owns is progress, not the client's to do
      withRecruiter: tasks.filter((task) => task.isAssigned).map(toItem),
      waitingOnYou: tasks
        .filter((task) => !task.isAssigned && task.status !== 'DONE')
        .map(toItem),
    };
  }

  private async countByDecision(
    workspaceId: string,
    projectId: string,
  ): Promise<Record<string, number>> {
    const rows: Array<{ decision: string; count: string }> =
      await this.dataSource.query(
        `SELECT COALESCE("clientDecision"::text, 'PENDING') AS decision, COUNT(*)::text AS count
         FROM "${getWorkspaceSchemaName(workspaceId)}"."_candidate"
         WHERE "projectId" = $1 AND "deletedAt" IS NULL AND "sharedAt" IS NOT NULL
         GROUP BY 1`,
        [projectId],
      );

    return Object.fromEntries(
      rows.map((row) => [row.decision, Number(row.count)]),
    );
  }

  private async findSharedCandidates(
    workspaceId: string,
    projectId: string,
  ): Promise<ClientJobStatus['sharedCandidates']['candidates']> {
    return this.dataSource.query(
      `SELECT id AS "candidateId", name,
              COALESCE("clientDecision"::text, 'PENDING') AS decision,
              "clientFeedback" AS "feedback"
       FROM "${getWorkspaceSchemaName(workspaceId)}"."_candidate"
       WHERE "projectId" = $1 AND "deletedAt" IS NULL AND "sharedAt" IS NOT NULL
       ORDER BY "sharedAt" DESC LIMIT ${MAX_SHARED_CANDIDATES}`,
      [projectId],
    );
  }

  // Linked to this contact, or to the project with no other contact named. An
  // item for a second contact on the same project stays private to them.
  private targetScopeSql(
    schema: string,
    target: 'noteTarget' | 'taskTarget',
    idColumn: 'noteId' | 'taskId',
  ): string {
    const targets = (condition: string) =>
      `EXISTS (SELECT 1 FROM "${schema}"."${target}" target
         WHERE target."${idColumn}" = item.id AND target."deletedAt" IS NULL AND ${condition})`;
    const isAnotherJob = `target."targetProjectId" IS NOT NULL AND target."targetProjectId" <> $1`;

    return `(
      (${targets('target."targetProjectId" = $1')} AND NOT ${targets('target."targetClientContactId" IS NOT NULL')})
      OR (${targets(`target."targetClientContactId" IN ${samePersonClientContactIdsSql(schema, '$2')}`)}
          AND (${targets('target."targetProjectId" = $1')} OR NOT ${targets(isAnotherJob)}))
    )`;
  }

  // Read through to_jsonb so a workspace without the audience field yet
  // returns nothing instead of failing
  private async findClientNotes(
    workspaceId: string,
    projectId: string,
    clientContactId: string,
  ): Promise<JobStatusItem[]> {
    const schema = getWorkspaceSchemaName(workspaceId);

    return this.dataSource.query(
      `SELECT item.id, item.title, LEFT(item."bodyV2Markdown", 500) AS text
       FROM "${schema}".note item
       WHERE item."deletedAt" IS NULL
         AND to_jsonb(item) ->> 'audience' = 'CLIENT'
         AND ${this.targetScopeSql(schema, 'noteTarget', 'noteId')}
       ORDER BY item."createdAt" DESC LIMIT ${MAX_ITEMS}`,
      [projectId, clientContactId],
    );
  }

  private async findClientTasks(
    workspaceId: string,
    projectId: string,
    clientContactId: string,
  ): Promise<Array<JobStatusItem & { isAssigned: boolean }>> {
    const schema = getWorkspaceSchemaName(workspaceId);

    return this.dataSource.query(
      `SELECT item.id, item.title, item.status::text AS status, item."dueAt",
              item."assigneeId" IS NOT NULL AS "isAssigned"
       FROM "${schema}".task item
       WHERE item."deletedAt" IS NULL
         AND to_jsonb(item) ->> 'audience' = 'CLIENT'
         AND ${this.targetScopeSql(schema, 'taskTarget', 'taskId')}
       ORDER BY item."createdAt" DESC LIMIT ${MAX_ITEMS}`,
      [projectId, clientContactId],
    );
  }
}
