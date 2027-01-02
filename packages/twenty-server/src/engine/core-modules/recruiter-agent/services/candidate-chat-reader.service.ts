import { Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';

import { DataSource } from 'typeorm';

import { type ExpandableChatMessage } from 'src/engine/core-modules/arx-chat/utils/expand-chat-transcript-turns.util';
import { formatCandidateChat } from 'src/engine/core-modules/recruiter-agent/utils/format-candidate-chat.util';
import { EXCLUDE_AGENT_CHAT_MESSAGES_SQL } from 'src/engine/core-modules/whatsapp-agent/constants/agent-chat-message-types.constant';
import { getWorkspaceSchemaName } from 'src/engine/workspace-datasource/utils/get-workspace-schema-name.util';

const MAX_MATCHES = 10;

export type CandidateChatMatch = {
  candidateId: string;
  name: string;
  projectId: string | null;
  projectName: string | null;
};

@Injectable()
export class CandidateChatReaderService {
  constructor(
    @InjectDataSource()
    private readonly dataSource: DataSource,
  ) {}

  // By id, or by every word of the name. Matches on the chat's own job win
  // over the same name on another job.
  async findCandidates({
    workspaceId,
    candidateId,
    name,
    projectId,
  }: {
    workspaceId: string;
    candidateId?: string;
    name?: string;
    projectId?: string;
  }): Promise<CandidateChatMatch[]> {
    const schema = getWorkspaceSchemaName(workspaceId);
    const words = (name ?? '').toLowerCase().split(/\s+/).filter(Boolean);
    const matches: CandidateChatMatch[] = await this.dataSource.query(
      `SELECT candidate.id AS "candidateId", candidate.name,
              project.id AS "projectId",
              COALESCE(NULLIF(project."searchName", ''), project.name) AS "projectName"
       FROM "${schema}"."_candidate" candidate
       LEFT JOIN "${schema}"."_project" project ON project.id = candidate."projectId"
       WHERE candidate."deletedAt" IS NULL AND project."deletedAt" IS NULL
         AND CASE WHEN $1::uuid IS NOT NULL THEN candidate.id = $1
             ELSE (SELECT bool_and(strpos(lower(candidate.name), word) > 0)
                   FROM unnest($2::text[]) word) END
       ORDER BY (project.id = $3::uuid) DESC NULLS LAST, candidate."createdAt" DESC
       LIMIT ${MAX_MATCHES}`,
      [candidateId ?? null, words, projectId ?? null],
    );
    const onThisJob = matches.filter(
      (match) => projectId && match.projectId === projectId,
    );

    return onThisJob.length > 0 ? onThisJob : matches;
  }

  async readChat(
    workspaceId: string,
    candidate: CandidateChatMatch,
  ): Promise<string | null> {
    const schema = getWorkspaceSchemaName(workspaceId);
    // Outreach rows can carry only the person. Internal instructions to the
    // candidate chat were never sent to anyone.
    const rows: Array<
      Omit<ExpandableChatMessage, 'createdAt'> & { createdAt: Date }
    > = await this.dataSource.query(
      `SELECT id, name, message, "messageObj", "createdAt", "whatsappDeliveryStatus"
       FROM "${schema}"."_chatMessage"
       WHERE "deletedAt" IS NULL
         AND ("candidateId" = $1 OR ("candidateId" IS NULL AND "personId" =
           (SELECT "peopleId" FROM "${schema}"."_candidate" WHERE id = $1)))
         AND name IS DISTINCT FROM 'agentInstruction'
         AND ${EXCLUDE_AGENT_CHAT_MESSAGES_SQL}
       ORDER BY "createdAt", position`,
      [candidate.candidateId],
    );

    return formatCandidateChat({
      candidateName: candidate.name,
      projectName: candidate.projectName,
      rows: rows.map((row) => ({
        ...row,
        createdAt: row.createdAt.toISOString(),
      })) as ExpandableChatMessage[],
    });
  }
}
