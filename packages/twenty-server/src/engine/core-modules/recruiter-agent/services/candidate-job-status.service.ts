import { Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';

import {
  getCandidateConversationStatusDefinition,
  parseCandidateFlags,
} from 'twenty-shared/arx';
import { DataSource } from 'typeorm';

import {
  jobLabel,
  resolveProjectStatus,
} from 'src/engine/core-modules/recruiter-agent/utils/job-status.util';
import { getWorkspaceSchemaName } from 'src/engine/workspace-datasource/utils/get-workspace-schema-name.util';

const MAX_TASKS = 10;

// Facts only; how to say them is in the candidate chat's prompt
export type CandidateJobStatus = {
  role: string;
  // The application is over in some way. Nothing else is given then, so the
  // chat cannot let slip a rejection or its reason.
  isUpdateComingFromRecruiter: boolean;
  isProfileSharedWithClient?: boolean;
  interview?: { start: string; end: string; timeZone: string } | null;
  isOfferLetterSent?: boolean;
  isOfferAccepted?: boolean;
  joiningDate?: string | null;
  hasJoined?: boolean;
  // Open tasks the recruiter labelled for candidates
  openItems?: string[];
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

const asRecord = (value: unknown): Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};

const asText = (value: unknown): string | null =>
  typeof value === 'string' && value.trim().length > 0 ? value.trim() : null;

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
  }): Promise<CandidateJobStatus | null> {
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

    const flags = parseCandidateFlags(row.candidateFlags) ?? {};
    const offer = asRecord(row.offer);
    const joining = asRecord(row.joining);
    const projectStatus = resolveProjectStatus(row);
    const role = jobLabel({
      id: 'this role',
      name: row.roleName,
      searchName: null,
    });
    const hasJoined = joining.joined === true || joining.status === 'joined';
    const isRejected = row.clientDecision === 'REJECTED';
    const isOfferAccepted =
      !isRejected &&
      !!(asText(offer.acceptedAt) || asText(offer.signedReceivedAt));
    const isClosed =
      isRejected ||
      flags.stopChat === true ||
      projectStatus === 'CLOSED' ||
      projectStatus === 'FILLED' ||
      getCandidateConversationStatusDefinition(row.candConversationStatus)
        ?.isTerminal === true;

    // A filled job is usually filled by the person who accepted
    if (isClosed && !hasJoined && !isOfferAccepted) {
      return { role, isUpdateComingFromRecruiter: true };
    }

    const slot = flags.bookedSlot;

    return {
      role,
      isUpdateComingFromRecruiter: false,
      isProfileSharedWithClient: row.isShared,
      interview: slot
        ? { start: slot.start, end: slot.end, timeZone: slot.timeZone }
        : null,
      // The offer column also holds budget and draft terms, so an offer only
      // counts once a letter exists
      isOfferLetterSent: !!offer.offerLetter,
      isOfferAccepted,
      joiningDate: asText(joining.joiningDate) ?? asText(offer.joiningDate),
      hasJoined,
      openItems: await this.findCandidateTaskTitles({
        schema,
        candidateId,
        projectId: row.projectId,
      }),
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
         JOIN "${schema}"."_project" p
           ON p.id = c."projectId" AND p."deletedAt" IS NULL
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
