import { Injectable, Logger } from '@nestjs/common';

import {
  type ObjectRecordCreateEvent,
  type ObjectRecordUpdateEvent,
} from 'twenty-shared/database-events';

import { OnDatabaseBatchEvent } from 'src/engine/api/graphql/graphql-query-runner/decorators/on-database-batch-event.decorator';
import { DatabaseEventAction } from 'src/engine/api/graphql/graphql-query-runner/enums/database-event-action';
import { AgentTaskWakeService } from 'src/engine/core-modules/recruiter-agent/services/agent-task-wake.service';
import {
  type AgentTaskSnapshot,
  isWakeableAgentTask,
} from 'src/engine/core-modules/recruiter-agent/utils/is-wakeable-agent-task.util';
import { WorkspaceEventBatch } from 'src/engine/workspace-event-emitter/types/workspace-event-batch.type';

// C2: an agent task that is TODO with a due date gets a wake job. A new due
// date queues a new job; the old one finds a different dueAt and skips.
@Injectable()
export class AgentTaskListener {
  private readonly logger = new Logger(AgentTaskListener.name);

  constructor(private readonly agentTaskWakeService: AgentTaskWakeService) {}

  @OnDatabaseBatchEvent('task', DatabaseEventAction.CREATED)
  async handleTaskCreated(
    payload: WorkspaceEventBatch<ObjectRecordCreateEvent<AgentTaskSnapshot>>,
  ): Promise<void> {
    await this.scheduleWakeable(
      payload.workspaceId,
      payload.events.map((event) => event.properties?.after),
    );
  }

  @OnDatabaseBatchEvent('task', DatabaseEventAction.UPDATED)
  async handleTaskUpdated(
    payload: WorkspaceEventBatch<ObjectRecordUpdateEvent<AgentTaskSnapshot>>,
  ): Promise<void> {
    await this.scheduleWakeable(
      payload.workspaceId,
      payload.events
        .filter((event) => {
          const updatedFields = event.properties?.updatedFields ?? [];

          return (
            updatedFields.length === 0 ||
            updatedFields.includes('dueAt') ||
            updatedFields.includes('status')
          );
        })
        .map((event) => event.properties?.after),
    );
  }

  private async scheduleWakeable(
    workspaceId: string,
    tasks: Array<AgentTaskSnapshot | undefined>,
  ): Promise<void> {
    for (const task of tasks) {
      if (!isWakeableAgentTask(task)) {
        continue;
      }

      try {
        await this.agentTaskWakeService.scheduleWake({
          workspaceId,
          taskId: task.id,
          dueAt: task.dueAt,
        });
      } catch (error) {
        this.logger.error(
          `Failed to queue wake for task ${task.id}: ${error instanceof Error ? error.message : String(error)}`,
        );
      }
    }
  }
}
