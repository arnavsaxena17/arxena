import { Injectable, Logger } from '@nestjs/common';
import { InjectDataSource, InjectRepository } from '@nestjs/typeorm';

import { WorkspaceActivationStatus } from 'twenty-shared/workspace';
import { DataSource, type ObjectLiteral, Repository } from 'typeorm';

import { InjectMessageQueue } from 'src/engine/core-modules/message-queue/decorators/message-queue.decorator';
import { MessageQueue } from 'src/engine/core-modules/message-queue/message-queue.constants';
import { MessageQueueService } from 'src/engine/core-modules/message-queue/services/message-queue.service';
import { AGENT_TASK_WAKE_JOB_NAME } from 'src/engine/core-modules/recruiter-agent/constants/recruiter-agent-job-names.constant';
import { SCHEDULED_TASK_PREFIX } from 'src/engine/core-modules/recruiter-agent/constants/agent-originated-message.constants';
import { type AgentTaskWakeJobData } from 'src/engine/core-modules/recruiter-agent/types/recruiter-agent-job-data.type';
import {
  buildTaskWakeJobId,
  computeDelayMs,
} from 'src/engine/core-modules/recruiter-agent/utils/build-delayed-job-id.util';
import { UserWorkspaceEntity } from 'src/engine/core-modules/user-workspace/user-workspace.entity';
import { WhatsappAgentRouterService } from 'src/engine/core-modules/whatsapp-agent/whatsapp-agent-router.service';
import { WhatsappAgentService } from 'src/engine/core-modules/whatsapp-agent/whatsapp-agent.service';
import { WorkspaceEntity } from 'src/engine/core-modules/workspace/workspace.entity';
import { GlobalWorkspaceOrmManager } from 'src/engine/twenty-orm/global-workspace-datasource/global-workspace-orm.manager';
import { buildSystemAuthContext } from 'src/engine/twenty-orm/utils/build-system-auth-context.util';
import { getWorkspaceSchemaName } from 'src/engine/workspace-datasource/utils/get-workspace-schema-name.util';

type TaskRecord = ObjectLiteral & {
  id: string;
  title: string | null;
  status: string | null;
  dueAt: string | Date | null;
  deletedAt: string | Date | null;
  bodyV2?: { markdown?: string | null } | null;
  createdBy?: { source?: string | null; workspaceMemberId?: string | null };
};

type TaskTargetRecord = ObjectLiteral & {
  targetProjectId?: string | null;
  targetCandidateId?: string | null;
};

// The Task record is the follow-up schedule. A delayed job wakes the agent
// and re-checks the task when it fires, so a cancelled or moved task needs no
// job cleanup.
@Injectable()
export class AgentTaskWakeService {
  private readonly logger = new Logger(AgentTaskWakeService.name);

  constructor(
    @InjectMessageQueue(MessageQueue.aiStreamQueue)
    private readonly messageQueueService: MessageQueueService,
    private readonly globalWorkspaceOrmManager: GlobalWorkspaceOrmManager,
    private readonly whatsappAgentService: WhatsappAgentService,
    private readonly whatsappAgentRouterService: WhatsappAgentRouterService,
    @InjectRepository(UserWorkspaceEntity)
    private readonly userWorkspaceRepository: Repository<UserWorkspaceEntity>,
    @InjectRepository(WorkspaceEntity)
    private readonly workspaceRepository: Repository<WorkspaceEntity>,
    @InjectDataSource()
    private readonly dataSource: DataSource,
  ) {}

  async scheduleWake({
    workspaceId,
    taskId,
    dueAt,
  }: {
    workspaceId: string;
    taskId: string;
    dueAt: string | Date;
  }): Promise<void> {
    const dueAtIso = new Date(dueAt).toISOString();

    // Same task and due date → same job ID, so a repeated event is a no-op
    await this.messageQueueService.add<AgentTaskWakeJobData>(
      AGENT_TASK_WAKE_JOB_NAME,
      { workspaceId, taskId, dueAt: dueAtIso },
      {
        id: buildTaskWakeJobId(taskId, dueAtIso),
        delay: computeDelayMs(dueAtIso),
      },
    );
  }

  // C3
  async handleWake(data: AgentTaskWakeJobData): Promise<void> {
    const loaded = await this.loadTaskWithTargets(
      data.workspaceId,
      data.taskId,
    );

    if (!loaded) {
      return;
    }

    const { task, targets } = loaded;

    if (
      task.status !== 'TODO' ||
      task.deletedAt ||
      !task.dueAt ||
      new Date(task.dueAt).toISOString() !== data.dueAt
    ) {
      // Done, deleted or moved since the job was queued
      return;
    }

    const recruiterWorkspaceMemberId = task.createdBy?.workspaceMemberId;

    if (!recruiterWorkspaceMemberId) {
      this.logger.warn(
        `Agent task ${task.id} has no creator workspace member; cannot pick a thread`,
      );

      return;
    }

    const userWorkspace = await this.findUserWorkspaceForMember(
      data.workspaceId,
      recruiterWorkspaceMemberId,
    );

    if (!userWorkspace) {
      return;
    }

    const projectId =
      targets.find((target) => !!target.targetProjectId)?.targetProjectId ??
      null;
    const candidateId =
      targets.find((target) => !!target.targetCandidateId)?.targetCandidateId ??
      null;

    const route = await this.whatsappAgentRouterService.routeToProject({
      workspaceId: data.workspaceId,
      userWorkspace,
      projectId,
      routedBy: 'agent',
    });

    const body = task.bodyV2?.markdown?.trim();
    const text = [
      `${SCHEDULED_TASK_PREFIX} ${task.title ?? '(untitled)'}${body ? ` — ${body}` : ''}`,
      `(taskId: ${task.id}${candidateId ? `, candidateId: ${candidateId}` : ''})`,
    ].join('\n');

    await this.whatsappAgentService.runAgentTurn({
      workspaceId: data.workspaceId,
      userWorkspaceId: userWorkspace.id,
      threadId: route.threadId,
      text,
    });
  }

  // C4: delayed jobs live in Redis; this re-queues them if Redis was flushed.
  // The job IDs stop duplicates.
  async recoverPendingWakes(): Promise<number> {
    const workspaces = await this.workspaceRepository.find({
      select: ['id'],
      where: { activationStatus: WorkspaceActivationStatus.ACTIVE },
    });
    let queued = 0;

    for (const workspace of workspaces) {
      try {
        const rows: Array<{ id: string; dueAt: Date }> =
          await this.dataSource.query(
            `SELECT id, "dueAt" FROM "${getWorkspaceSchemaName(workspace.id)}"."task"
             WHERE "createdBySource" = 'AGENT' AND status = 'TODO'
               AND "deletedAt" IS NULL AND "dueAt" > now()`,
          );

        for (const row of rows) {
          await this.scheduleWake({
            workspaceId: workspace.id,
            taskId: row.id,
            dueAt: row.dueAt,
          });
          queued++;
        }
      } catch (error) {
        // A workspace without the task table must not stop the others
        this.logger.warn(
          `Task wake recovery skipped workspace ${workspace.id}: ${error instanceof Error ? error.message : String(error)}`,
        );
      }
    }

    return queued;
  }

  private async loadTaskWithTargets(
    workspaceId: string,
    taskId: string,
  ): Promise<{ task: TaskRecord; targets: TaskTargetRecord[] } | null> {
    return this.globalWorkspaceOrmManager.executeInWorkspaceContext(
      async () => {
        const taskRepository =
          await this.globalWorkspaceOrmManager.getRepository<TaskRecord>(
            workspaceId,
            'task',
            { shouldBypassPermissionChecks: true },
          );
        const task = await taskRepository.findOne({
          where: { id: taskId },
          withDeleted: true,
        });

        if (!task) {
          return null;
        }

        const taskTargetRepository =
          await this.globalWorkspaceOrmManager.getRepository<TaskTargetRecord>(
            workspaceId,
            'taskTarget',
            { shouldBypassPermissionChecks: true },
          );
        const targets = await taskTargetRepository.find({
          where: { taskId },
        });

        return { task, targets };
      },
      buildSystemAuthContext(workspaceId),
    );
  }

  private async findUserWorkspaceForMember(
    workspaceId: string,
    workspaceMemberId: string,
  ): Promise<UserWorkspaceEntity | null> {
    const rows: Array<{ userId: string }> = await this.dataSource.query(
      `SELECT "userId" FROM "${getWorkspaceSchemaName(workspaceId)}"."workspaceMember"
       WHERE id = $1 LIMIT 1`,
      [workspaceMemberId],
    );
    const userId = rows[0]?.userId;

    if (!userId) {
      return null;
    }

    return this.userWorkspaceRepository.findOne({
      where: { userId, workspaceId },
    });
  }
}
