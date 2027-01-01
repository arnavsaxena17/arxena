import { Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';

import { FieldActorSource } from 'twenty-shared/types';
import { DataSource, type ObjectLiteral } from 'typeorm';

import { samePersonClientContactIdsSql } from 'src/engine/core-modules/client-agent/utils/same-person-client-contact-ids.util';
import { findDefaultRecruiterId } from 'src/engine/core-modules/client-agent/utils/find-default-recruiter-id.util';
import { transformRichTextValue } from 'src/engine/core-modules/record-transformer/utils/transform-rich-text.util';
import { AgentTaskWakeService } from 'src/engine/core-modules/recruiter-agent/services/agent-task-wake.service';
import { GlobalWorkspaceOrmManager } from 'src/engine/twenty-orm/global-workspace-datasource/global-workspace-orm.manager';
import { buildSystemAuthContext } from 'src/engine/twenty-orm/utils/build-system-auth-context.util';
import { getWorkspaceSchemaName } from 'src/engine/workspace-datasource/utils/get-workspace-schema-name.util';

const MAX_TITLE_LENGTH = 120;
const MAX_LISTED_REMINDERS = 10;

// Marks the reminders the client chat set, so a new one replaces only its own
// and never one the main agent set about the same client
const CLIENT_CHAT_NAME = 'Client assistant';
const MAIN_AGENT_NAME = 'Arxena agent';

type SavedRecord = ObjectLiteral & { id: string };

export type SetReminderInput = {
  workspaceId: string;
  at: Date;
  note: string;
  setBy: 'main_agent' | 'client_chat';
  // Whose agent wakes up; the project's recruiter when left out
  recruiterMemberId?: string | null;
  projectId?: string | null;
  candidateId?: string | null;
  clientContactId?: string | null;
};

// A reminder is a Task the agent owns, linked to its project in the same step.
// AgentTaskWakeService wakes the main agent when it is due.
@Injectable()
export class ReminderService {
  constructor(
    private readonly globalWorkspaceOrmManager: GlobalWorkspaceOrmManager,
    private readonly agentTaskWakeService: AgentTaskWakeService,
    @InjectDataSource()
    private readonly dataSource: DataSource,
  ) {}

  async setReminder({
    workspaceId,
    at,
    note,
    setBy,
    recruiterMemberId,
    projectId: requestedProjectId,
    candidateId,
    clientContactId,
  }: SetReminderInput): Promise<{ reminderId: string }> {
    const schema = getWorkspaceSchemaName(workspaceId);
    // In the desk chat the current project is not the candidate's
    const projectId = candidateId
      ? await this.findCandidateProjectId(schema, candidateId)
      : (requestedProjectId ?? null);
    const project = projectId
      ? await this.findProjectOrThrow(schema, projectId)
      : null;
    const ownerId =
      recruiterMemberId ??
      project?.recruiterId ??
      (await findDefaultRecruiterId(this.dataSource, workspaceId));

    if (!ownerId) {
      throw new Error('There is no recruiter to remind');
    }

    if (setBy === 'client_chat' && clientContactId) {
      const pendingId = await this.findClientChatReminder(
        schema,
        clientContactId,
        projectId,
      );

      if (pendingId) {
        await this.updateReminder({
          workspaceId,
          reminderId: pendingId,
          at,
          note,
        });

        return { reminderId: pendingId };
      }
    }

    const actor = {
      source: FieldActorSource.AGENT,
      workspaceMemberId: ownerId,
      name: setBy === 'client_chat' ? CLIENT_CHAT_NAME : MAIN_AGENT_NAME,
      context: {},
    };
    const text = await this.buildText(note);

    const reminderId = await this.runInWorkspace(workspaceId, async () => {
      const taskRepository = await this.getRepository(workspaceId, 'task');
      const taskTargetRepository = await this.getRepository(
        workspaceId,
        'taskTarget',
      );
      const task = await taskRepository.save({
        ...text,
        status: 'TODO',
        dueAt: at,
        createdBy: actor,
        updatedBy: actor,
      });
      const targets = [
        ...(projectId ? [{ targetProjectId: projectId }] : []),
        ...(candidateId ? [{ targetCandidateId: candidateId }] : []),
        ...(clientContactId
          ? [{ targetClientContactId: clientContactId }]
          : []),
      ];

      try {
        for (const target of targets) {
          await taskTargetRepository.save({
            ...target,
            taskId: task.id,
            createdBy: actor,
            updatedBy: actor,
          });
        }
      } catch (error) {
        // An unlinked reminder would wake the agent in the wrong chat
        await taskRepository.softDelete({ id: task.id });

        throw error;
      }

      return task.id;
    });

    // The task listener queues this too; the claim keeps it to one wake
    await this.agentTaskWakeService.scheduleWake({
      workspaceId,
      taskId: reminderId,
      dueAt: at,
    });

    return { reminderId };
  }

  async updateReminder({
    workspaceId,
    reminderId,
    at,
    note,
    isDone = false,
  }: {
    workspaceId: string;
    reminderId: string;
    at?: Date;
    note?: string;
    isDone?: boolean;
  }): Promise<void> {
    const rows: Array<{ id: string }> = await this.dataSource.query(
      `SELECT id FROM "${getWorkspaceSchemaName(workspaceId)}"."task"
       WHERE id = $1 AND "deletedAt" IS NULL AND "createdBySource" = 'AGENT'
         AND "assigneeId" IS NULL
       LIMIT 1`,
      [reminderId],
    );

    if (!rows[0]) {
      throw new Error(`${reminderId} is not one of your reminders`);
    }

    const text = note ? await this.buildText(note) : {};

    await this.runInWorkspace(workspaceId, async () => {
      const taskRepository = await this.getRepository(workspaceId, 'task');

      await taskRepository.save({
        id: reminderId,
        ...text,
        ...(at ? { dueAt: at } : {}),
        status: isDone ? 'DONE' : 'TODO',
      });
    });

    if (at && !isDone) {
      await this.agentTaskWakeService.scheduleWake({
        workspaceId,
        taskId: reminderId,
        dueAt: at,
      });
    }
  }

  // The recruiter's own open reminders, the one due closest to now first
  async listOpenReminders({
    workspaceId,
    recruiterMemberId,
  }: {
    workspaceId: string;
    recruiterMemberId: string;
  }): Promise<Array<{ id: string; title: string; dueAt: Date | null }>> {
    return this.dataSource.query(
      `SELECT id, title, "dueAt" FROM "${getWorkspaceSchemaName(workspaceId)}"."task"
       WHERE "deletedAt" IS NULL AND "createdBySource" = 'AGENT'
         AND "assigneeId" IS NULL AND status::text = 'TODO'
         AND "createdByWorkspaceMemberId" = $1
       ORDER BY ABS(EXTRACT(EPOCH FROM ("dueAt" - now()))) NULLS LAST
       LIMIT ${MAX_LISTED_REMINDERS}`,
      [recruiterMemberId],
    );
  }

  // The body repeats nothing the title already says in full
  private async buildText(note: string) {
    const isLong = note.length > MAX_TITLE_LENGTH;

    return {
      title: isLong ? `${note.slice(0, MAX_TITLE_LENGTH - 1)}…` : note,
      bodyV2: isLong
        ? await transformRichTextValue({ markdown: note, blocknote: null })
        : { markdown: null, blocknote: null },
    };
  }

  private async findCandidateProjectId(
    schema: string,
    candidateId: string,
  ): Promise<string | null> {
    const rows: Array<{ projectId: string | null }> =
      await this.dataSource.query(
        `SELECT "projectId" FROM "${schema}"."_candidate"
         WHERE id = $1 AND "deletedAt" IS NULL LIMIT 1`,
        [candidateId],
      );

    if (!rows[0]) {
      throw new Error(`Candidate ${candidateId} not found`);
    }

    return rows[0].projectId;
  }

  private async findProjectOrThrow(
    schema: string,
    projectId: string,
  ): Promise<{ recruiterId: string | null }> {
    const rows: Array<{ recruiterId: string | null }> =
      await this.dataSource.query(
        `SELECT "recruiterId" FROM "${schema}"."_project"
         WHERE id = $1 AND "deletedAt" IS NULL LIMIT 1`,
        [projectId],
      );

    if (!rows[0]) {
      throw new Error(`Project ${projectId} not found`);
    }

    return rows[0];
  }

  private async findClientChatReminder(
    schema: string,
    clientContactId: string,
    projectId: string | null,
  ): Promise<string | null> {
    const rows: Array<{ id: string }> = await this.dataSource.query(
      `SELECT task.id FROM "${schema}"."task" task
       WHERE task."deletedAt" IS NULL AND task.status::text = 'TODO'
         AND task."createdBySource" = 'AGENT' AND task."createdByName" = $3
         AND EXISTS (
           SELECT 1 FROM "${schema}"."taskTarget" target
           WHERE target."taskId" = task.id AND target."deletedAt" IS NULL
             AND target."targetClientContactId" IN ${samePersonClientContactIdsSql(schema, '$1')}
         )
         AND ($2::uuid IS NULL OR EXISTS (
           SELECT 1 FROM "${schema}"."taskTarget" target
           WHERE target."taskId" = task.id AND target."deletedAt" IS NULL
             AND target."targetProjectId" = $2
         ))
       ORDER BY task."createdAt" DESC LIMIT 1`,
      [clientContactId, projectId, CLIENT_CHAT_NAME],
    );

    return rows[0]?.id ?? null;
  }

  private runInWorkspace<TResult>(
    workspaceId: string,
    callback: () => Promise<TResult>,
  ): Promise<TResult> {
    return this.globalWorkspaceOrmManager.executeInWorkspaceContext(
      callback,
      buildSystemAuthContext(workspaceId),
    );
  }

  private getRepository(workspaceId: string, objectName: string) {
    return this.globalWorkspaceOrmManager.getRepository<SavedRecord>(
      workspaceId,
      objectName,
      { shouldBypassPermissionChecks: true },
    );
  }
}
