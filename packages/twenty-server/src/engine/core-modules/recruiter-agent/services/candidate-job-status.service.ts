import { Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';

import { DataSource } from 'typeorm';

import {
  buildCandidateStanding,
  type CandidateStanding,
} from 'src/engine/core-modules/recruiter-agent/utils/build-candidate-standing.util';
import {
  jobLabel,
  resolveProjectStatus,
} from 'src/engine/core-modules/recruiter-agent/utils/job-status.util';
import { getWorkspaceSchemaName } from 'src/engine/workspace-datasource/utils/get-workspace-schema-name.util';

const MAX_TASKS = 10;

export type CandidateJobStatus = Omit<
  CandidateStanding,
  'nextStep' | 'needsRecruiterUpdate'
> & {
  role: string;
  nextSteps: string[];
};

type CandidateRow = {
  projectId: string;
  roleName: string | null;
  projectStatus: string | null;
  isActive: boolean | null;
  candConversationStatus: string | null;
  candidateFlags: unknown;
  clientDecision: string | null;
  isShared: boolean;
  offer: unknown;
  joining: unknown;
};

// What a candidate may know: their own application and nothing about anyone
// else. The candidate id comes from the chat, never from the model.
@Injectable()
export class CandidateJobStatusService {
  constructor(
    @InjectDataSource()
    private readonly dataSource: DataSource,
  ) {}

  async getStatus({
    workspaceId,
    candidateId,
  }: {
    workspaceId: string;
    candidateId: string;
  }): Promise<{
    status: CandidateJobStatus;
    needsRecruiterUpdate: boolean;
  } | null> {
    const schema = getWorkspaceSchemaName(workspaceId);
    // The role is read from name only: searchName is the recruiter's own
    // label and often names the client
    const rows: CandidateRow[] = await this.dataSource.query(
      `SELECT p.id AS "projectId", p.name AS "roleName",
              p."projectStatus"::text AS "projectStatus", p."isActive",
              c."candConversationStatus"::text AS "candConversationStatus",
              c."candidateFlags", c."clientDecision"::text AS "clientDecision",
              c."sharedAt" IS NOT NULL AS "isShared", c.offer, c.joining
       FROM "${schema}"."_candidate" c
       JOIN "${schema}"."_project" p ON p.id = c."projectId"
       WHERE c.id = $1 AND c."deletedAt" IS NULL AND p."deletedAt" IS NULL
       LIMIT 1`,
      [candidateId],
    );
    const row = rows[0];

    if (!row) {
      return null;
    }

    const { nextStep, needsRecruiterUpdate, ...standing } =
      buildCandidateStanding({
        ...row,
        projectStatus: resolveProjectStatus(row),
      });
    const taskTitles = needsRecruiterUpdate
      ? []
      : await this.findCandidateTaskTitles({
          schema,
          candidateId,
          projectId: row.projectId,
        });

    return {
      status: {
        role: jobLabel({
          id: 'this role',
          name: row.roleName,
          searchName: null,
        }),
        ...standing,
        nextSteps: [nextStep, ...taskTitles],
      },
      needsRecruiterUpdate,
    };
  }

  // Through to_jsonb so a workspace without the field yet reads as no guidance
  async getGuidance({
    workspaceId,
    candidateId,
  }: {
    workspaceId: string;
    candidateId: string;
  }): Promise<string | null> {
    const schema = getWorkspaceSchemaName(workspaceId);
    const rows: Array<{ guidance: string | null }> =
      await this.dataSource.query(
        `SELECT to_jsonb(p) ->> 'candidateGuidance' AS guidance
         FROM "${schema}"."_candidate" c
         JOIN "${schema}"."_project" p ON p.id = c."projectId"
         WHERE c.id = $1 AND c."deletedAt" IS NULL LIMIT 1`,
        [candidateId],
      );

    return rows[0]?.guidance?.trim() || null;
  }

  // Tasks for this candidate, or for every candidate on the job. A task that
  // names any other candidate or person is not theirs to see.
  private async findCandidateTaskTitles({
    schema,
    candidateId,
    projectId,
  }: {
    schema: string;
    candidateId: string;
    projectId: string;
  }): Promise<string[]> {
    const targets = (condition: string) =>
      `EXISTS (SELECT 1 FROM "${schema}"."taskTarget" target
         WHERE target."taskId" = item.id AND target."deletedAt" IS NULL AND ${condition})`;
    const rows: Array<{ title: string | null }> = await this.dataSource.query(
      `SELECT item.title
       FROM "${schema}".task item
       WHERE item."deletedAt" IS NULL AND item.status::text <> 'DONE'
         AND to_jsonb(item) ->> 'audience' = 'CANDIDATE'
         AND (
           ${targets('target."targetCandidateId" = $1')}
           OR (${targets('target."targetProjectId" = $2')}
               AND NOT ${targets('(target."targetCandidateId" IS NOT NULL OR target."targetPersonId" IS NOT NULL)')})
         )
       ORDER BY item."dueAt" ASC NULLS LAST LIMIT ${MAX_TASKS}`,
      [candidateId, projectId],
    );

    return rows
      .map((row) => row.title?.trim() ?? '')
      .filter((title) => title.length > 0);
  }
}
