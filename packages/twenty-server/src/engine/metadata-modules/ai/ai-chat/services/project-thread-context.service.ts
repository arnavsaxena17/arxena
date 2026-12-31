import { Injectable, Logger } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';

import {
  CANDIDATE_CONVERSATION_STATUS_VALUES,
  getCandidateConversationStatusDefinition,
} from 'twenty-shared/arx';
import { DataSource, type EntityManager } from 'typeorm';

import { ClientAccessService } from 'src/engine/core-modules/client-agent/services/client-access.service';
import { clientProjectScopeSql } from 'src/engine/core-modules/client-agent/utils/client-project-scope.util';
import { redactCompanyNames } from 'src/engine/core-modules/client-agent/utils/redact-company-names.util';
import { ServiceAgreementStatusService } from 'src/engine/core-modules/service-agreement/services/service-agreement-status.service';
import { DESK_PROJECT_NAME } from 'src/engine/metadata-modules/ai/ai-chat/constants/desk-project-name.constant';
import { ProjectFactsService } from 'src/engine/metadata-modules/ai/ai-chat/services/project-facts.service';
import { getWorkspaceSchemaName } from 'src/engine/workspace-datasource/utils/get-workspace-schema-name.util';

const MAX_OPEN_TASKS = 20;
const MAX_BRIEF_LENGTH = 2_000;

// The desk thread is not tied to a job, so ad hoc work lands in this project
const DESK_PROJECT_DESCRIPTION =
  'Desk search project — general ad-hoc searches (people and companies) that are not tied to a specific hiring project land here.';

type ProjectRow = {
  id: string;
  name: string | null;
  searchName: string | null;
  specificCriteria: string | null;
  talentConsiderations: string | null;
  candidateGuidance: string | null;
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
    private readonly clientAccessService: ClientAccessService,
    private readonly serviceAgreementStatusService: ServiceAgreementStatusService,
    private readonly projectFactsService: ProjectFactsService,
  ) {}

  async getThreadProjectId(threadId: string): Promise<string | null> {
    const rows: Array<{ projectId: string | null }> =
      await this.dataSource.query(
        `SELECT "projectId" FROM core."agentChatThread" WHERE id = $1 LIMIT 1`,
        [threadId],
      );

    return rows[0]?.projectId ?? null;
  }

  async getThreadClientContactId(threadId: string): Promise<string | null> {
    const rows: Array<{ clientContactId: string | null }> =
      await this.dataSource.query(
        `SELECT "clientContactId" FROM core."agentChatThread" WHERE id = $1 LIMIT 1`,
        [threadId],
      );

    return rows[0]?.clientContactId ?? null;
  }

  // Client-safe brief: project facts the client may see, shared-candidate
  // counts, and the client's own requirements. Never the recruiter pipeline
  // summary or fitment internals.
  async buildClientBrief(
    workspaceId: string,
    projectId: string,
    clientContactId: string,
  ): Promise<string> {
    const schema = getWorkspaceSchemaName(workspaceId);

    try {
      const projects: Array<{
        id: string;
        name: string | null;
        searchName: string | null;
        jobLocation: string | null;
        clientRequirements: string | null;
        clientBrief: string | null;
      }> = await this.dataSource.query(
        `SELECT p.id, p.name, p."searchName", p."jobLocation", p."clientRequirements", p."clientBrief"
         FROM "${schema}"."_project" p
         WHERE p.id = $1 AND p."deletedAt" IS NULL
           AND ${clientProjectScopeSql(schema, '$2')} LIMIT 1`,
        [projectId, clientContactId],
      );

      const project = projects[0];

      if (!project) {
        return '';
      }

      const lines = [
        `This WhatsApp thread is about one project only: "${project.searchName ?? project.name ?? projectId}" (projectId: ${project.id}).`,
      ];

      if (project.jobLocation) {
        lines.push(`Location: ${project.jobLocation}`);
      }

      if (project.clientRequirements) {
        lines.push(
          `Client requirements (the client's own words):\n${truncate(project.clientRequirements)}`,
        );
      }

      if (project.clientBrief) {
        lines.push(`Client brief:\n${truncate(project.clientBrief)}`);
      }

      const shared: Array<{ decision: string | null; count: string }> =
        await this.dataSource.query(
          `SELECT "clientDecision" AS decision, COUNT(*)::text AS count
           FROM "${schema}"."_candidate"
           WHERE "projectId" = $1 AND "deletedAt" IS NULL
             AND "sharedAt" IS NOT NULL
           GROUP BY 1`,
          [projectId],
        );

      if (shared.length > 0) {
        const total = shared.reduce((sum, row) => sum + Number(row.count), 0);
        const parts = shared
          .map((row) => `${row.count} ${row.decision ?? 'PENDING'}`)
          .join('; ');

        lines.push(
          `Shared candidates: ${total}. By client decision: ${parts}.`,
        );
      } else {
        lines.push('No candidates have been shared with this client yet.');
      }

      const agreement =
        await this.serviceAgreementStatusService.describeForClient(
          workspaceId,
          clientContactId,
        );

      if (agreement) {
        lines.push(agreement);
      }

      lines.push(
        `Client contact id: ${clientContactId}. Only this client's projects and shared candidates are in scope.`,
      );

      const { hiddenCompanyNames } = await this.clientAccessService.getAccess({
        workspaceId,
        clientContactId,
      });

      return redactCompanyNames(lines.join('\n\n'), hiddenCompanyNames);
    } catch (error) {
      this.logger.warn(
        `Client brief failed for ${projectId}: ${error instanceof Error ? error.message : String(error)}`,
      );

      return '';
    }
  }

  // The desk thread is not tied to a job, but every search tool needs a project
  // to write its tab. Ad hoc work goes to the workspace's Desk project, created
  // on first use so the agent never has to ask which project a one-off lookup
  // belongs to.
  async getOrCreateDeskProjectId(
    workspaceId: string,
    recruiterId?: string | null,
  ): Promise<string | null> {
    const schema = getWorkspaceSchemaName(workspaceId);

    try {
      const existing = await this.findDeskProjectId(schema);

      if (existing) {
        return existing;
      }

      return await this.dataSource.transaction(async (manager) => {
        // Two turns can arrive together on a fresh workspace; the lock keeps
        // them from creating two Desk projects.
        await manager.query(`SELECT pg_advisory_xact_lock(hashtext($1))`, [
          `desk-project:${workspaceId}`,
        ]);

        const raced = await this.findDeskProjectId(schema, manager);

        if (raced) {
          return raced;
        }

        // A project with no recruiter cannot start a candidate chat: the chat
        // resolves its sender from recruiterId and fails with "Workspace member
        // not found for job". Stamp the member who triggered the turn.
        // The actor names are NOT NULL without a default in some workspaces.
        const created: Array<{ id: string }> = await manager.query(
          `INSERT INTO "${schema}"."_project"
             (name, description, "isActive", "recruiterId",
              "createdBySource", "updatedBySource", "createdByName", "updatedByName")
           VALUES ($1, $2, true, $3, 'AGENT', 'AGENT', 'Arxena agent', 'Arxena agent')
           RETURNING id`,
          [DESK_PROJECT_NAME, DESK_PROJECT_DESCRIPTION, recruiterId ?? null],
        );

        return created[0]?.id ?? null;
      });
    } catch (error) {
      // A missing desk project should degrade the turn, not fail it
      this.logger.warn(
        `Desk project lookup failed for ${workspaceId}: ${error instanceof Error ? error.message : String(error)}`,
      );

      return null;
    }
  }

  private async findDeskProjectId(
    schema: string,
    manager?: EntityManager,
  ): Promise<string | null> {
    const runner = manager ?? this.dataSource;
    const rows: Array<{ id: string }> = await runner.query(
      `SELECT id FROM "${schema}"."_project"
       WHERE lower(name) = lower($1) AND "deletedAt" IS NULL
       ORDER BY "createdAt" ASC LIMIT 1`,
      [DESK_PROJECT_NAME],
    );

    return rows[0]?.id ?? null;
  }

  async buildProjectBrief(
    workspaceId: string,
    projectId: string,
  ): Promise<string> {
    const schema = getWorkspaceSchemaName(workspaceId);

    try {
      const projects: ProjectRow[] = await this.dataSource.query(
        `SELECT p.id, p.name, p."searchName", p."specificCriteria", p."talentConsiderations",
                to_jsonb(p) ->> 'candidateGuidance' AS "candidateGuidance"
         FROM "${schema}"."_project" p WHERE p.id = $1 AND "deletedAt" IS NULL LIMIT 1`,
        [projectId],
      );

      const project = projects[0];

      if (!project) {
        return '';
      }

      const lines = [
        `This WhatsApp thread is about one project only: "${project.searchName ?? project.name ?? projectId}" (projectId: ${project.id}).`,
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

      lines.push(
        project.candidateGuidance
          ? `Candidate guidance (all the candidate chat is told about this role):\n${truncate(project.candidateGuidance)}`
          : 'Candidate guidance: none yet. The candidate chat does not see the instructions above; draft guidance and save it with set_candidate_guidance once the recruiter approves.',
      );

      const agreement =
        await this.serviceAgreementStatusService.describeForProject(
          workspaceId,
          projectId,
        );

      if (agreement) {
        lines.push(agreement);
      }

      lines.push(
        ...(await this.projectFactsService.describe({
          workspaceId,
          schema,
          projectId,
        })),
      );

      const pipeline = await this.summarisePipeline(schema, projectId);

      if (pipeline) {
        lines.push(pipeline);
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

  // Where every candidate conversation on the project stands, grouped the
  // way the recruiter acts on them
  private async summarisePipeline(
    schema: string,
    projectId: string,
  ): Promise<string | null> {
    const rows: Array<{ status: string | null; count: string }> =
      await this.dataSource.query(
        `SELECT "candConversationStatus"::text AS status, COUNT(*)::text AS count
         FROM "${schema}"."_candidate"
         WHERE "projectId" = $1 AND "deletedAt" IS NULL
         GROUP BY 1`,
        [projectId],
      );

    if (rows.length === 0) {
      return null;
    }

    const total = rows.reduce((sum, row) => sum + Number(row.count), 0);
    const counts = rows
      .map((row) => {
        const definition = getCandidateConversationStatusDefinition(row.status);

        return {
          count: Number(row.count),
          order: CANDIDATE_CONVERSATION_STATUS_VALUES.findIndex(
            (value) => value === row.status,
          ),
          text: `${row.count} ${definition ? `${definition.label} (${definition.value})` : 'no status'}`,
        };
      })
      .sort((left, right) => right.order - left.order)
      .map((entry) => entry.text);

    const fitment = await this.summariseFitment(schema, projectId);

    return (
      `Candidates on this project: ${total}. By conversation status: ${counts.join('; ')}.` +
      (fitment ? ` ${fitment}` : '')
    );
  }

  // Fitment drift, so the brief shows a candidate who fell below the bar
  // without needing a wake. A row with no score is not counted.
  private async summariseFitment(
    schema: string,
    projectId: string,
  ): Promise<string | null> {
    const rows: Array<{ outcome: string | null; count: string }> =
      await this.dataSource.query(
        `SELECT "otherFields"->>'fitmentOutcome' AS outcome, COUNT(*)::text AS count
         FROM "${schema}"."_candidate"
         WHERE "projectId" = $1 AND "deletedAt" IS NULL
           AND "otherFields"->>'fitmentOutcome' IN ('pass', 'unknown', 'fail')
         GROUP BY 1`,
        [projectId],
      );

    if (rows.length === 0) {
      return null;
    }

    const byOutcome = new Map(
      rows.map((row) => [row.outcome, Number(row.count)]),
    );
    const parts = ['pass', 'unknown', 'fail']
      .map((outcome) => {
        const count = byOutcome.get(outcome) ?? 0;

        return count > 0 ? `${count} ${outcome}` : null;
      })
      .filter((part): part is string => part !== null);

    return parts.length > 0 ? `Fitment: ${parts.join(' / ')}.` : null;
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
