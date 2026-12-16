import {
  Injectable,
  Logger,
  type OnModuleDestroy,
  type OnModuleInit,
} from '@nestjs/common';
import { randomUUID } from 'crypto';

import {
  type ChatSimulationRecorder,
  getChatSimulationRecorder,
  registerChatSimulationRecorder,
  type SimulatedCalendarRecord,
  type SimulatedEmailRecord,
} from 'src/engine/core-modules/arx-chat/utils/chat-simulation-recorder.util';
import { WorkspaceQueryService } from 'src/engine/core-modules/workspace-modifications/workspace-modifications.service';

type ContactMatch = {
  personId: string | null;
  candidateId: string | null;
  clientContactId: string | null;
  projectId: string | null;
  recruiterId: string | null;
};

const EMPTY_CONTACT: ContactMatch = {
  personId: null,
  candidateId: null,
  clientContactId: null,
  projectId: null,
  recruiterId: null,
};

// Writes the lab's mock email and calendar sends into the same chatMessage
// table the lanes read, so the transcript shows them next to WhatsApp rows.
@Injectable()
export class ChatSimulationRecorderService
  implements ChatSimulationRecorder, OnModuleInit, OnModuleDestroy
{
  private readonly logger = new Logger(ChatSimulationRecorderService.name);

  constructor(
    private readonly workspaceQueryService: WorkspaceQueryService,
  ) {}

  onModuleInit(): void {
    registerChatSimulationRecorder(this);
  }

  onModuleDestroy(): void {
    if (getChatSimulationRecorder() === this) {
      registerChatSimulationRecorder(null);
    }
  }

  async recordEmail(input: SimulatedEmailRecord): Promise<void> {
    try {
      const workspaceId =
        input.workspaceId ??
        (await this.workspaceQueryService.getWorkspaceIdFromToken(input.token));
      if (!workspaceId) {
        return;
      }

      const schema = this.workspaceQueryService.getDataSourceSchema(workspaceId);
      const contact = await this.findContactByEmail(
        workspaceId,
        schema,
        input.to,
      );
      const recruiterId = await this.findRecruiterIdByEmail(
        workspaceId,
        schema,
        input.from ?? null,
      );
      const attachments = input.attachments ?? [];
      const message = [
        `Subject: ${input.subject}`,
        '',
        input.body,
        ...(attachments.length > 0
          ? ['', `Attachments: ${attachments.join(', ')}`]
          : []),
      ].join('\n');

      await this.insertChatMessage({
        workspaceId,
        schema,
        channel: 'EMAIL',
        typeOfMessage: 'email_out',
        name: 'Email',
        message,
        phoneFrom: input.from ?? '',
        phoneTo: input.to,
        externalMessageId: `sim_email_${randomUUID()}`,
        messageObj: {
          simulated: true,
          channel: 'EMAIL',
          subject: input.subject,
          body: input.body,
          attachments,
        },
        contact,
        recruiterId,
      });
    } catch (error) {
      this.logger.warn(
        `Could not record simulated email: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }

  async recordCalendar(input: SimulatedCalendarRecord): Promise<void> {
    try {
      const workspaceId =
        input.workspaceId ??
        (await this.workspaceQueryService.getWorkspaceIdFromToken(input.token));
      if (!workspaceId) {
        return;
      }

      const schema = this.workspaceQueryService.getDataSourceSchema(workspaceId);
      const attendees = input.attendees.filter(Boolean);
      let contact: ContactMatch = EMPTY_CONTACT;
      let contactEmail: string | null = null;

      for (const email of attendees) {
        const match = await this.findContactByEmail(workspaceId, schema, email);
        if (match.personId || match.candidateId || match.clientContactId) {
          contact = match;
          contactEmail = email;
          break;
        }
      }

      const recruiterEmail =
        attendees.find((email) => email !== contactEmail) ?? null;
      const recruiterId = await this.findRecruiterIdByEmail(
        workspaceId,
        schema,
        recruiterEmail,
      );
      const message = [
        `Calendar invite: ${input.summary}`,
        `${input.start} - ${input.end}${input.timeZone ? ` (${input.timeZone})` : ''}`,
        ...(input.location ? [`Location: ${input.location}`] : []),
        ...(input.description ? ['', input.description] : []),
      ].join('\n');

      await this.insertChatMessage({
        workspaceId,
        schema,
        channel: 'EMAIL',
        typeOfMessage: 'calendar_out',
        name: 'Calendar',
        message,
        phoneFrom: recruiterEmail ?? '',
        phoneTo: contactEmail ?? attendees[0] ?? '',
        externalMessageId: `sim_calendar_${randomUUID()}`,
        messageObj: {
          simulated: true,
          channel: 'EMAIL',
          kind: 'calendar',
          summary: input.summary,
          start: input.start,
          end: input.end,
          timeZone: input.timeZone ?? null,
          location: input.location ?? null,
          description: input.description ?? null,
          attendees,
        },
        contact,
        recruiterId,
      });
    } catch (error) {
      this.logger.warn(
        `Could not record simulated calendar event: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }

  private async findContactByEmail(
    workspaceId: string,
    schema: string,
    email: string | null | undefined,
  ): Promise<ContactMatch> {
    const normalized = email?.trim().toLowerCase();
    if (!normalized) {
      return EMPTY_CONTACT;
    }

    const rows = await this.workspaceQueryService.executeWorkspaceRawQuery<
      Array<Record<string, unknown>>
    >(
      `SELECT p.id AS "personId",
              c.id AS "candidateId",
              c."projectId" AS "candidateProjectId",
              cc.id AS "clientContactId",
              cc."projectId" AS "clientProjectId"
       FROM "${schema}".person p
       LEFT JOIN "${schema}"."_candidate" c
         ON c."peopleId" = p.id AND c."deletedAt" IS NULL
       LEFT JOIN "${schema}"."_clientContact" cc
         ON cc."personId" = p.id AND cc."deletedAt" IS NULL
       WHERE p."deletedAt" IS NULL
         AND (
           LOWER(p."emailsPrimaryEmail") = $1
           OR p."emailsAdditionalEmails" @> $2::jsonb
         )
       LIMIT 1`,
      [normalized, JSON.stringify([normalized])],
      workspaceId,
    );

    const row = rows[0];
    if (!row) {
      return EMPTY_CONTACT;
    }

    return {
      personId: (row.personId as string | null) ?? null,
      candidateId: (row.candidateId as string | null) ?? null,
      clientContactId: (row.clientContactId as string | null) ?? null,
      projectId:
        ((row.candidateProjectId as string | null) ??
          (row.clientProjectId as string | null)) ??
        null,
      recruiterId: null,
    };
  }

  private async findRecruiterIdByEmail(
    workspaceId: string,
    schema: string,
    email: string | null | undefined,
  ): Promise<string | null> {
    const normalized = email?.trim().toLowerCase();
    if (!normalized) {
      return null;
    }

    const rows = await this.workspaceQueryService.executeWorkspaceRawQuery<
      Array<{ id: string }>
    >(
      `SELECT id FROM "${schema}"."workspaceMember"
       WHERE "deletedAt" IS NULL AND LOWER("userEmail") = $1
       LIMIT 1`,
      [normalized],
      workspaceId,
    );

    return rows[0]?.id ?? null;
  }

  private async insertChatMessage({
    workspaceId,
    schema,
    channel,
    typeOfMessage,
    name,
    message,
    phoneFrom,
    phoneTo,
    externalMessageId,
    messageObj,
    contact,
    recruiterId,
  }: {
    workspaceId: string;
    schema: string;
    channel: 'EMAIL';
    typeOfMessage: string;
    name: string;
    message: string;
    phoneFrom: string;
    phoneTo: string;
    externalMessageId: string;
    messageObj: Record<string, unknown>;
    contact: ContactMatch;
    recruiterId: string | null;
  }): Promise<void> {
    await this.workspaceQueryService.executeWorkspaceRawQuery(
      `INSERT INTO "${schema}"."_chatMessage"
         (id, name, "phoneFrom", "phoneTo", message, "messageObj",
          "externalMessageId", "whatsappDeliveryStatus", "typeOfMessage",
          "createdBySource", "createdByName", "updatedBySource", "updatedByName",
          "personId", "recruiterId", "projectId", "candidateId",
          "clientContactId", channel)
       VALUES
         ($1, $2, $3, $4, $5, $6::jsonb,
          $7, $8, $9,
          'SYSTEM', 'System', 'SYSTEM', 'System',
          $10, $11, $12, $13, $14, $15::"${schema}"."_chatMessage_channel_enum")`,
      [
        randomUUID(),
        name,
        phoneFrom,
        phoneTo,
        message,
        JSON.stringify(messageObj),
        externalMessageId,
        'sent',
        typeOfMessage,
        contact.personId,
        recruiterId ?? contact.recruiterId,
        contact.projectId,
        contact.candidateId,
        contact.clientContactId,
        channel,
      ],
      workspaceId,
    );
  }
}
