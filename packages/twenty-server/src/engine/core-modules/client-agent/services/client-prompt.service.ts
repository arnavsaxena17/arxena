import { Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';

import { DataSource } from 'typeorm';

import { ClientAccessService } from 'src/engine/core-modules/client-agent/services/client-access.service';
import { redactCompanyNames } from 'src/engine/core-modules/client-agent/utils/redact-company-names.util';
import {
  CLIENT_CHAT_GUARDRAILS,
  REQUEST_FEEDBACK_STAGE,
  SHARE_SHORTLIST_STAGE,
  START_CLIENT_CHAT_STAGE,
  resolveClientChatPrompt,
  type ClientChatStagePrompt,
} from 'src/engine/core-modules/workspace-modifications/object-apis/data/prompts';
import { getWorkspaceSchemaName } from 'src/engine/workspace-datasource/utils/get-workspace-schema-name.util';

export type ClientChatStage =
  | 'startClientChat'
  | 'shareShortlist'
  | 'requestFeedback';

const STAGES: Record<ClientChatStage, ClientChatStagePrompt> = {
  startClientChat: START_CLIENT_CHAT_STAGE,
  shareShortlist: SHARE_SHORTLIST_STAGE,
  requestFeedback: REQUEST_FEEDBACK_STAGE,
};

const MAX_SUMMARY_MESSAGES = 20;

// Renders the client conversation prompt the same way the candidate lane
// renders CANDIDATE_CHAT_PROMPT: the stage supplies the objective, the
// instructions and the first message; the template, the guardrails and the
// transcript summary are shared. This is what makes resolveClientChatPrompt,
// CLIENT_CHAT_GUARDRAILS and the stage prompts live rather than dead code.
@Injectable()
export class ClientPromptService {
  constructor(
    @InjectDataSource()
    private readonly dataSource: DataSource,
    private readonly clientAccessService: ClientAccessService,
  ) {}

  async buildClientChatPrompt({
    workspaceId,
    projectId,
    clientContactId,
    stage,
    instruction,
  }: {
    workspaceId: string;
    projectId: string | null;
    clientContactId: string;
    stage: ClientChatStage;
    instruction?: string | null;
  }): Promise<string> {
    const schema = getWorkspaceSchemaName(workspaceId);
    const stagePrompt = STAGES[stage];

    const [contact, project, projectPrompts, summary] = await Promise.all([
      this.findClientContact(schema, clientContactId),
      projectId ? this.findProject(schema, projectId) : Promise.resolve(null),
      projectId
        ? this.findProjectPrompts(schema, projectId)
        : Promise.resolve(null),
      this.buildConversationSummary(schema, clientContactId),
    ]);

    const variables: Record<string, unknown> = {
      clientContact: {
        firstName: contact?.firstName?.trim() || 'there',
        lastName: contact?.lastName?.trim() || '',
        name: [contact?.firstName, contact?.lastName]
          .filter((part) => part && part.trim().length > 0)
          .join(' '),
      },
      project: {
        id: projectId ?? '',
        name: project?.label ?? 'your project',
      },
      client_conversation_summary: summary,
      workspaceMember: {
        name: { firstName: contact?.recruiterFirstName?.trim() || 'the team' },
      },
      workspaceCompany: {
        companyName: contact?.companyName?.trim() || 'Arxena',
      },
    };

    const stageValues = {
      stageObjective: this.replace(stagePrompt.objective, variables),
      stageInstructions: this.replace(stagePrompt.instructions, variables),
      firstMessage: this.replace(stagePrompt.firstMessage, variables),
      stagePromptName: stagePrompt.promptName,
    };

    const template = resolveClientChatPrompt(projectPrompts);
    const rendered = this.replace(template, { ...variables, ...stageValues });

    const parts = [rendered.trim(), CLIENT_CHAT_GUARDRAILS];

    if (instruction && instruction.trim().length > 0) {
      parts.push(
        `The recruiter asked you to pass this on to the client now:\n${instruction.trim()}`,
      );
    }

    const { hiddenCompanyNames } = await this.clientAccessService.getAccess({
      workspaceId,
      clientContactId,
    });

    return redactCompanyNames(parts.join('\n\n'), hiddenCompanyNames);
  }

  private replace(
    template: string,
    variables: Record<string, unknown>,
  ): string {
    return template.replace(/\$\{([^}]+)\}/g, (match, path: string) => {
      const parts = path.split(/\??\./).filter(Boolean);
      let value: unknown = variables;

      for (const part of parts) {
        if (value === null || value === undefined) {
          return match;
        }

        value = (value as Record<string, unknown>)[part];
      }

      return value !== null && value !== undefined ? String(value) : match;
    });
  }

  private async findClientContact(
    schema: string,
    clientContactId: string,
  ): Promise<{
    firstName: string | null;
    lastName: string | null;
    recruiterFirstName: string | null;
    companyName: string | null;
  } | null> {
    const rows: Array<{
      firstName: string | null;
      lastName: string | null;
      recruiterFirstName: string | null;
      companyName: string | null;
    }> = await this.dataSource.query(
      `SELECT person."nameFirstName" AS "firstName",
              person."nameLastName" AS "lastName",
              wm."nameFirstName" AS "recruiterFirstName",
              company.name AS "companyName"
       FROM "${schema}"."_clientContact" cc
       LEFT JOIN "${schema}".person person ON person.id = cc."personId"
       LEFT JOIN "${schema}"."workspaceMember" wm ON wm.id::text = cc."workspaceMemberId"
       LEFT JOIN "${schema}".company company ON company.id = cc."companyId"
       WHERE cc.id = $1 AND cc."deletedAt" IS NULL LIMIT 1`,
      [clientContactId],
    );

    return rows[0] ?? null;
  }

  private async findProject(
    schema: string,
    projectId: string,
  ): Promise<{ label: string } | null> {
    const rows: Array<{
      name: string | null;
      searchName: string | null;
    }> = await this.dataSource.query(
      `SELECT name, "searchName" FROM "${schema}"."_project"
       WHERE id = $1 AND "deletedAt" IS NULL LIMIT 1`,
      [projectId],
    );

    const row = rows[0];

    if (!row) {
      return null;
    }

    return {
      label: row.searchName?.trim() || row.name?.trim() || projectId,
    };
  }

  private async findProjectPrompts(
    schema: string,
    projectId: string,
  ): Promise<unknown> {
    const rows: Array<{ prompts: unknown }> = await this.dataSource.query(
      `SELECT prompts FROM "${schema}"."_project" WHERE id = $1 LIMIT 1`,
      [projectId],
    );

    return rows[0]?.prompts ?? null;
  }

  private async buildConversationSummary(
    schema: string,
    clientContactId: string,
  ): Promise<string> {
    const rows: Array<{
      direction: string;
      message: string | null;
      createdAt: Date;
    }> = await this.dataSource.query(
      `SELECT "typeOfMessage" AS direction, message, "createdAt"
       FROM "${schema}"."_chatMessage"
       WHERE "clientContactId" = $1 AND "deletedAt" IS NULL
         AND "typeOfMessage" IN ('client_in', 'client_out')
       ORDER BY "createdAt" DESC LIMIT $2`,
      [clientContactId, MAX_SUMMARY_MESSAGES],
    );

    if (rows.length === 0) {
      return 'No previous conversation with this client.';
    }

    return rows
      .reverse()
      .map((row) => {
        const speaker =
          row.direction === 'client_in' ? 'Client' : 'Recruiter';
        const text = (row.message ?? '').replace(/\s+/g, ' ').trim();

        return `${speaker}: ${text.slice(0, 400)}`;
      })
      .join('\n');
  }
}
