import { Injectable, Logger } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';

import {
  getCandidateConversationStatusDefinition,
  HIRING_PLAN_STAGE_LABELS,
} from 'twenty-shared/arx';
import { DataSource } from 'typeorm';

import { OutreachTabService } from 'src/engine/core-modules/outreach-command/services/outreach-tab.service';
import { SourcingBudgetService } from 'src/engine/core-modules/outreach-command/services/sourcing-budget.service';
import { SourcingLedgerService } from 'src/engine/core-modules/outreach-command/services/sourcing-ledger.service';
import { computeSourcingFunnel } from 'src/engine/core-modules/outreach-command/utils/sourcing-ledger.util';
import { ProviderCallLogService } from 'src/engine/core-modules/provider-call-log/services/provider-call-log.service';
import { HiringPlanService } from 'src/engine/core-modules/recruiter-agent/services/hiring-plan.service';
import {
  type JobChoice,
  jobLabel,
  type JobStatusItem,
  type JobStatusProject,
  matchJobsByName,
  parseAudience,
  type ProjectStatus,
  resolveProjectStatus,
} from 'src/engine/core-modules/recruiter-agent/utils/job-status.util';
import { getWorkspaceSchemaName } from 'src/engine/workspace-datasource/utils/get-workspace-schema-name.util';

const MAX_PEOPLE = 20;
const MAX_ITEMS = 20;
const MAX_MATCHES = 10;
const COST_WINDOW_DAYS = 30;

type SharedCandidate = {
  candidateId: string;
  name: string | null;
  decision: string;
  feedback: string | null;
};

type OpenQuestion = {
  candidateId: string;
  name: string | null;
  question: string | null;
};

type BookedInterview = {
  candidateId: string;
  name: string | null;
  start: string | null;
  timeZone: string | null;
  interviewWith: string | null;
};

export type RecruiterJobStatus = {
  job: {
    id: string;
    name: string;
    location: string | null;
    status: ProjectStatus;
  };
  candidates: { total: number; byStatus: Record<string, number> };
  plan: Array<{ stage: string; target: string; actual: number | null }>;
  // Null when the sourcing data could not be read
  sourcing: {
    people: number;
    pass: number;
    unknown: number;
    fail: number;
    contactablePasses: number;
    naukriCreditsUsed: number;
    spentUsdLast30Days: number;
    runBudgetUsd: number | null;
    runBudgetLeftUsd: number | null;
  } | null;
  sharedWithClient: SharedCandidate[];
  openQuestions: OpenQuestion[];
  interviews: BookedInterview[];
  notes: JobStatusItem[];
  tasks: JobStatusItem[];
  nextSteps: { recruiter: string[]; client: string[]; candidates: string[] };
};

export type RecruiterJobStatusResult =
  | { kind: 'status'; status: RecruiterJobStatus }
  | {
      kind: 'choose';
      jobs: JobChoice[];
    }
  | { kind: 'not_found' };

type ProjectRow = JobStatusProject & {
  jobLocation: string | null;
  candidateCount: number;
};

// The recruiter's view of a job: every project, the whole funnel, sourcing
// spend, and notes and next steps for all three audiences.
@Injectable()
export class RecruiterJobStatusService {
  private readonly logger = new Logger(RecruiterJobStatusService.name);

  constructor(
    @InjectDataSource()
    private readonly dataSource: DataSource,
    private readonly hiringPlanService: HiringPlanService,
    private readonly sourcingLedgerService: SourcingLedgerService,
    private readonly sourcingBudgetService: SourcingBudgetService,
    private readonly outreachTabService: OutreachTabService,
    private readonly providerCallLogService: ProviderCallLogService,
  ) {}

  async getStatus({
    workspaceId,
    job,
    projectId,
    threadProjectId,
  }: {
    workspaceId: string;
    job?: string;
    projectId?: string;
    threadProjectId?: string;
  }): Promise<RecruiterJobStatusResult> {
    const projects = await this.findProjects(workspaceId);
    const wantedId = projectId ?? (job?.trim() ? undefined : threadProjectId);
    const matches = wantedId
      ? projects.filter((project) => project.id === wantedId)
      : matchJobsByName(projects, job ?? '');

    if (matches.length === 0) {
      return { kind: 'not_found' };
    }

    if (matches.length > 1) {
      return {
        kind: 'choose',
        jobs: matches.slice(0, MAX_MATCHES).map((project) => ({
          id: project.id,
          name: jobLabel(project),
          location: project.jobLocation,
          status: resolveProjectStatus(project),
          candidates: project.candidateCount,
        })),
      };
    }

    return {
      kind: 'status',
      status: await this.buildStatus(workspaceId, matches[0]),
    };
  }

  private async findProjects(workspaceId: string): Promise<ProjectRow[]> {
    const schema = getWorkspaceSchemaName(workspaceId);

    return this.dataSource.query(
      `SELECT p.id, p.name, p."searchName", p."jobLocation",
              p."projectStatus"::text AS "projectStatus", p."isActive",
              (SELECT COUNT(*)::int FROM "${schema}"."_candidate" c
               WHERE c."projectId" = p.id AND c."deletedAt" IS NULL) AS "candidateCount"
       FROM "${schema}"."_project" p
       WHERE p."deletedAt" IS NULL
       ORDER BY p."isActive" DESC NULLS LAST, p."updatedAt" DESC`,
    );
  }

  private async buildStatus(
    workspaceId: string,
    project: ProjectRow,
  ): Promise<RecruiterJobStatus> {
    const schema = getWorkspaceSchemaName(workspaceId);
    const [
      byStatus,
      progress,
      sourcing,
      sharedWithClient,
      openQuestions,
      interviews,
      notes,
      tasks,
    ] = await Promise.all([
      this.countByStatus(schema, project.id),
      this.hiringPlanService.getProgress(workspaceId, project.id),
      this.readSourcing(workspaceId, project.id),
      this.findSharedCandidates(schema, project.id),
      this.findOpenQuestions(schema, project.id),
      this.findInterviews(schema, project.id),
      this.findItems(schema, project.id, 'note'),
      this.findItems(schema, project.id, 'task'),
    ]);
    const status = resolveProjectStatus(project);
    const awaitingDecision = sharedWithClient.filter(
      (candidate) => candidate.decision === 'PENDING',
    ).length;
    const taskTitles = (audience: JobStatusItem['audience']): string[] =>
      tasks
        .filter((task) => task.audience === audience)
        .map(
          (task) =>
            `${task.title ?? '(untitled)'}${task.about ? ` (${task.about})` : ''}`,
        );
    const screened =
      byStatus[
        getCandidateConversationStatusDefinition('SCREENING_COMPLETE')?.label ??
          ''
      ] ?? 0;

    return {
      job: {
        id: project.id,
        name: jobLabel(project),
        location: project.jobLocation,
        status,
      },
      candidates: {
        total: Object.values(byStatus).reduce((sum, count) => sum + count, 0),
        byStatus,
      },
      plan: progress.stages.map((stage) => ({
        stage: HIRING_PLAN_STAGE_LABELS[stage.key],
        target:
          stage.targetMin === stage.targetMax
            ? `${stage.targetMin}`
            : `${stage.targetMin}–${stage.targetMax}`,
        actual: stage.actual,
      })),
      sourcing,
      sharedWithClient,
      openQuestions,
      interviews,
      notes,
      tasks,
      nextSteps: {
        recruiter: [
          ...openQuestions.map(
            (entry) =>
              `Answer ${entry.name ?? 'a candidate'}: "${entry.question ?? ''}"`,
          ),
          ...(screened > 0
            ? [`Decide on ${screened} candidate(s) who finished screening`]
            : []),
          ...taskTitles('RECRUITER'),
        ],
        client: [
          ...(awaitingDecision > 0
            ? [`Give a decision on ${awaitingDecision} shared candidate(s)`]
            : []),
          ...taskTitles('CLIENT'),
        ],
        candidates: [
          ...interviews.map(
            (entry) =>
              `${entry.name ?? 'A candidate'}: interview at ${entry.start ?? 'a booked time'}`,
          ),
          ...taskTitles('CANDIDATE'),
        ],
      },
    };
  }

  private async countByStatus(
    schema: string,
    projectId: string,
  ): Promise<Record<string, number>> {
    const rows: Array<{ status: string | null; count: string }> =
      await this.dataSource.query(
        `SELECT "candConversationStatus"::text AS status, COUNT(*)::text AS count
         FROM "${schema}"."_candidate"
         WHERE "projectId" = $1 AND "deletedAt" IS NULL GROUP BY 1`,
        [projectId],
      );

    return Object.fromEntries(
      rows.map((row) => [
        getCandidateConversationStatusDefinition(row.status)?.label ??
          'Not contacted',
        Number(row.count),
      ]),
    );
  }

  // Sourcing data lives in the cache and the request log. A failure there must
  // not cost the recruiter the rest of the status.
  private async readSourcing(
    workspaceId: string,
    projectId: string,
  ): Promise<RecruiterJobStatus['sourcing']> {
    try {
      const [people, events, budget, cost] = await Promise.all([
        this.outreachTabService.getAll({
          workspaceId,
          projectId,
          tab: 'people',
        }),
        this.sourcingLedgerService.read(workspaceId, projectId),
        this.sourcingBudgetService.getStatus(workspaceId, projectId),
        this.providerCallLogService.getProjectCost({
          workspaceId,
          projectId,
          sinceDays: COST_WINDOW_DAYS,
        }),
      ]);
      const funnel = computeSourcingFunnel(people);

      return {
        people: funnel.rows,
        ...funnel.outcomes,
        contactablePasses: funnel.qualified,
        naukriCreditsUsed: events.reduce(
          (sum, event) =>
            event.kind === 'enrich' ? sum + event.resdexCredits : sum,
          0,
        ),
        spentUsdLast30Days: Number(cost.chargedUsd.toFixed(2)),
        runBudgetUsd: budget.runCapUsd ?? null,
        runBudgetLeftUsd: budget.remainingUsd ?? null,
      };
    } catch (error) {
      this.logger.warn(
        `Sourcing status failed for ${projectId}: ${error instanceof Error ? error.message : String(error)}`,
      );

      return null;
    }
  }

  private async findSharedCandidates(
    schema: string,
    projectId: string,
  ): Promise<SharedCandidate[]> {
    return this.dataSource.query(
      `SELECT id AS "candidateId", name,
              COALESCE("clientDecision"::text, 'PENDING') AS decision,
              "clientFeedback" AS feedback
       FROM "${schema}"."_candidate"
       WHERE "projectId" = $1 AND "deletedAt" IS NULL AND "sharedAt" IS NOT NULL
       ORDER BY "sharedAt" DESC LIMIT 50`,
      [projectId],
    );
  }

  private async findOpenQuestions(
    schema: string,
    projectId: string,
  ): Promise<OpenQuestion[]> {
    return this.dataSource.query(
      `SELECT id AS "candidateId", name,
              "candidateFlags" -> 'awaitingHuman' ->> 'question' AS question
       FROM "${schema}"."_candidate"
       WHERE "projectId" = $1 AND "deletedAt" IS NULL
         AND jsonb_typeof("candidateFlags" -> 'awaitingHuman') = 'object'
       ORDER BY "updatedAt" DESC LIMIT ${MAX_PEOPLE}`,
      [projectId],
    );
  }

  private async findInterviews(
    schema: string,
    projectId: string,
  ): Promise<BookedInterview[]> {
    return this.dataSource.query(
      `SELECT id AS "candidateId", name,
              "candidateFlags" -> 'bookedSlot' ->> 'start' AS start,
              "candidateFlags" -> 'bookedSlot' ->> 'timeZone' AS "timeZone",
              "candidateFlags" -> 'bookedSlot' ->> 'interviewWith' AS "interviewWith"
       FROM "${schema}"."_candidate"
       WHERE "projectId" = $1 AND "deletedAt" IS NULL
         AND jsonb_typeof("candidateFlags" -> 'bookedSlot') = 'object'
         AND ("candidateFlags" -> 'bookedSlot' ->> 'end')::timestamptz > NOW()
       ORDER BY 3 ASC LIMIT ${MAX_PEOPLE}`,
      [projectId],
    );
  }

  // Linked to the job, one of its candidates, or one of its client contacts
  private async findItems(
    schema: string,
    projectId: string,
    kind: 'note' | 'task',
  ): Promise<JobStatusItem[]> {
    const rows: Array<
      Omit<JobStatusItem, 'audience'> & { audience: string | null }
    > = await this.dataSource.query(
      `WITH linked AS (
         SELECT target."${kind}Id" AS id, MAX(COALESCE(candidate.name, contact.name)) AS about
         FROM "${schema}"."${kind}Target" target
         LEFT JOIN "${schema}"."_candidate" candidate
           ON candidate.id = target."targetCandidateId" AND candidate."projectId" = $1
         LEFT JOIN "${schema}"."_clientContact" contact
           ON contact.id = target."targetClientContactId"
          AND (contact."projectId" = $1
               OR contact.id = (SELECT "primaryClientContactId" FROM "${schema}"."_project" WHERE id = $1))
         WHERE target."deletedAt" IS NULL
           AND (target."targetProjectId" = $1 OR candidate.id IS NOT NULL OR contact.id IS NOT NULL)
         GROUP BY 1
       )
       SELECT item.id, item.title, LEFT(item."bodyV2Markdown", 300) AS text,
              to_jsonb(item) ->> 'audience' AS audience, linked.about
              ${kind === 'task' ? ', item.status::text AS status, item."dueAt"' : ''}
       FROM linked
       JOIN "${schema}"."${kind}" item ON item.id = linked.id
       WHERE item."deletedAt" IS NULL
         ${kind === 'task' ? `AND item.status::text IS DISTINCT FROM 'DONE'` : ''}
       ORDER BY ${kind === 'task' ? 'item."dueAt" ASC NULLS LAST' : 'item."createdAt" DESC'}
       LIMIT ${MAX_ITEMS}`,
      [projectId],
    );

    return rows.map((row) => ({
      ...row,
      audience: parseAudience(row.audience),
    }));
  }
}
