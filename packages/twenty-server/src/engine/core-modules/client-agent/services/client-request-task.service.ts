import { Injectable } from '@nestjs/common';

import { type ObjectLiteral } from 'typeorm';

import { buildCreatedByFromSystem } from 'src/engine/core-modules/actor/utils/build-created-by-from-system.util';
import { GlobalWorkspaceOrmManager } from 'src/engine/twenty-orm/global-workspace-datasource/global-workspace-orm.manager';
import { buildSystemAuthContext } from 'src/engine/twenty-orm/utils/build-system-auth-context.util';

type SavedRecord = ObjectLiteral & { id: string };

// Turns a client's request into a task the recruiter owns. Labelled for the
// client, so they see their own request when they ask for the job's status.
@Injectable()
export class ClientRequestTaskService {
  constructor(
    private readonly globalWorkspaceOrmManager: GlobalWorkspaceOrmManager,
  ) {}

  async create({
    workspaceId,
    projectId,
    clientContactId,
    recruiterId,
    title,
    note,
  }: {
    workspaceId: string;
    projectId: string;
    clientContactId: string;
    recruiterId: string | null;
    title: string;
    note: string;
  }): Promise<string> {
    return this.globalWorkspaceOrmManager.executeInWorkspaceContext(
      async () => {
        const [taskRepository, taskTargetRepository] = await Promise.all(
          ['task', 'taskTarget'].map((objectName) =>
            this.globalWorkspaceOrmManager.getRepository<SavedRecord>(
              workspaceId,
              objectName,
              { shouldBypassPermissionChecks: true },
            ),
          ),
        );
        const systemActor = buildCreatedByFromSystem();
        const actors = { createdBy: systemActor, updatedBy: systemActor };
        const task = await taskRepository.save({
          ...actors,
          title,
          bodyV2: { markdown: note, blocknote: null },
          status: 'TODO',
          assigneeId: recruiterId,
          audience: 'CLIENT',
        });

        // One row per link, as the app itself saves them
        await taskTargetRepository.save([
          { ...actors, taskId: task.id, targetProjectId: projectId },
          {
            ...actors,
            taskId: task.id,
            targetClientContactId: clientContactId,
          },
        ]);

        return task.id;
      },
      buildSystemAuthContext(workspaceId),
    );
  }
}
