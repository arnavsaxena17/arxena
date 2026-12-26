import { Injectable, Logger } from '@nestjs/common';
import { InjectDataSource, InjectRepository } from '@nestjs/typeorm';

import { WorkspaceActivationStatus } from 'twenty-shared/workspace';
import { DataSource, type ObjectLiteral, Repository } from 'typeorm';

import { InjectCacheStorage } from 'src/engine/core-modules/cache-storage/decorators/cache-storage.decorator';
import { CacheStorageService } from 'src/engine/core-modules/cache-storage/services/cache-storage.service';
import { CacheStorageNamespace } from 'src/engine/core-modules/cache-storage/types/cache-storage-namespace.enum';
import { InjectMessageQueue } from 'src/engine/core-modules/message-queue/decorators/message-queue.decorator';
import { MessageQueue } from 'src/engine/core-modules/message-queue/message-queue.constants';
import { MessageQueueService } from 'src/engine/core-modules/message-queue/services/message-queue.service';
import { AGENT_TASK_WAKE_JOB_NAME } from 'src/engine/core-modules/recruiter-agent/constants/recruiter-agent-job-names.constant';
import {
  capSimulationDelay,
  isChatSimulationEnabled,
} from 'src/engine/core-modules/arx-chat/utils/chat-simulation.util';
import { getChatSimulationPhone } from 'src/engine/core-modules/whatsapp-agent/whatsapp-simulation-context';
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
  targetClientContactId?: string | null;
};

// The queue driver only dedupes waiting jobs, and a delayed job is not
// waiting, so the claim is what stops repeated events and recovery runs from
// queueing the same wake twice. It outlives the delay so it still holds when
// the job fires.
const SCHEDULE_CLAIM_BUFFER_MS = 60 * 60 * 1000;

// One wake turn per task and due date, even if duplicate jobs already exist.
const WAKE_CLAIM_TTL_MS = 15 * 60 * 1000;

const scheduledWakeKey = (taskId: string, dueAt: string) =>
  `agent-task-wake-scheduled:${taskId}:${new Date(dueAt).getTime()}`;

const ranWakeKey = (taskId: string, dueAt: string) =>
  `agent-task-wake-ran:${taskId}:${new Date(dueAt).getTime()}`;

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
    @InjectCacheStorage(CacheStorageNamespace.EngineRecruiterAgent)
    private readonly cache: CacheStorageService,
  ) {}

  async scheduleWake({
    workspaceId,
    taskId,
    dueAt,
  }: {
    workspaceId: string;
    taskId: string;
    dueAt: string | Date;
  }): Promise<boolean> {
    const dueAtIso = new Date(dueAt).toISOString();
    const delay = capSimulationDelay(computeDelayMs(dueAtIso));
    const key = scheduledWakeKey(taskId, dueAtIso);
    const claimed = await this.cache.setIfAbsent(
      key,
      true,
      delay + SCHEDULE_CLAIM_BUFFER_MS,
    );

    if (!claimed) {
      return false;
    }

    try {
      await this.messageQueueService.add<AgentTaskWakeJobData>(
        AGENT_TASK_WAKE_JOB_NAME,
        {
          workspaceId,
          taskId,
          dueAt: dueAtIso,
          simulation: isChatSimulationEnabled(),
          phone: getChatSimulationPhone(),
        },
        {
          id: buildTaskWakeJobId(taskId, dueAtIso),
          delay,
        },
      );
    } catch (error) {
      // The claim would otherwise block every retry for the whole delay.
      await this.cache.del(key).catch(() => undefined);

      throw error;
    }

    return true;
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

    const claimed = await this.cache.setIfAbsent(
      ranWakeKey(data.taskId, data.dueAt),
      true,
      WAKE_CLAIM_TTL_MS,
    );

    if (!claimed) {
      // A duplicate job for the same task and due date already ran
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

    const clientContactId =
      targets.find((target) => !!target.targetClientContactId)
        ?.targetClientContactId ?? null;

    const route = await this.whatsappAgentRouterService.routeToProject({
      workspaceId: data.workspaceId,
      userWorkspace,
      projectId,
      routedBy: 'agent',
    });

    const body = task.bodyV2?.markdown?.trim();
    const text = [
      `${SCHEDULED_TASK_PREFIX} ${task.title ?? '(untitled)'}${body ? ` — ${body}` : ''}`,
      `(taskId: ${task.id}${candidateId ? `, candidateId: ${candidateId}` : ''}${clientContactId ? `, clientContactId: ${clientContactId}` : ''})`,
    ].join('\n');

    await this.whatsappAgentService.runAgentTurn({
      workspaceId: data.workspaceId,
      userWorkspaceId: userWorkspace.id,
      threadId: route.threadId,
      text,
    });
  }

  // C4: delayed jobs live in Redis; this re-queues them if Redis was flushed.
  // The schedule claim stops duplicates across processes.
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
          const scheduled = await this.scheduleWake({
            workspaceId: workspace.id,
            taskId: row.id,
            dueAt: row.dueAt,
          });

          if (scheduled) {
            queued++;
          }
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
