import {
  Injectable,
  Logger,
  type OnModuleDestroy,
  type OnModuleInit,
} from '@nestjs/common';
import { randomUUID } from 'crypto';

import { type ObjectLiteral } from 'typeorm';

import {
  type ChatSimulationRecorder,
  getChatSimulationRecorder,
  registerChatSimulationRecorder,
  type SimulatedCalendarRecord,
  type SimulatedEmailRecord,
} from 'src/engine/core-modules/arx-chat/utils/chat-simulation-recorder.util';
import { buildCreatedByFromSystem } from 'src/engine/core-modules/actor/utils/build-created-by-from-system.util';
import { withWorkspaceRepository } from 'src/engine/core-modules/arx-chat/utils/workspace-repository.util';
import { WorkspaceQueryService } from 'src/engine/core-modules/workspace-modifications/workspace-modifications.service';
import { GlobalWorkspaceOrmManager } from 'src/engine/twenty-orm/global-workspace-datasource/global-workspace-orm.manager';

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
    private readonly globalWorkspaceOrmManager: GlobalWorkspaceOrmManager,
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
       ORDER BY cc."createdAt" DESC NULLS LAST LIMIT 1`,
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
    const systemActor = buildCreatedByFromSystem();

    await withWorkspaceRepository<{ id: string } & ObjectLiteral, unknown>(
      {
        globalWorkspaceOrmManager: this.globalWorkspaceOrmManager,
        workspaceId,
        objectName: 'chatMessage',
      },
      (repository) =>
        repository.insert({
          name,
          phoneFrom,
          phoneTo,
          message,
          messageObj,
          externalMessageId,
          whatsappDeliveryStatus: 'sent',
          typeOfMessage,
          createdBy: systemActor,
          updatedBy: systemActor,
          personId: contact.personId,
          recruiterId: recruiterId ?? contact.recruiterId,
          projectId: contact.projectId,
          candidateId: contact.candidateId,
          clientContactId: contact.clientContactId,
          channel,
        }),
    );
  }
}
