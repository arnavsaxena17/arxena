import { Injectable } from '@nestjs/common';
import { SchedulerRegistry } from '@nestjs/schedule';

import { v4 as uuidv4 } from 'uuid';

import { UpdateChat } from 'src/engine/core-modules/arx-chat/services/candidate-engagement/update-chat';
import { capSimulationDelay } from 'src/engine/core-modules/arx-chat/utils/chat-simulation.util';
import { StaticGraphQLService } from 'src/engine/core-modules/graphql/static-graphql.service';
import { WorkspaceQueryService } from 'src/engine/core-modules/workspace-modifications/workspace-modifications.service';

@Injectable()
export class ScheduledJobService {
  private workspaceQueryService: WorkspaceQueryService;

  constructor(
    private schedulerRegistry: SchedulerRegistry,
    workspaceQueryService: WorkspaceQueryService,
    private readonly staticGraphQLService: StaticGraphQLService,
  ) {
    this.workspaceQueryService = workspaceQueryService;
  }

  scheduleJobForSpecificTime(data: any, scheduledTime: Date): string {
    const projectId = uuidv4();
    const now = new Date();
    const timeUntilExecution = capSimulationDelay(
      scheduledTime.getTime() - now.getTime(),
    );

    if (timeUntilExecution <= 0) {
      console.log('Target time is in the past, executing immediately');
      this.executeScheduledJob(data);

      return uuidv4(); // Return a job ID even for immediate execution
    }

    console.log(
      `Scheduling job ${projectId} to run at ${scheduledTime.toISOString()}`,
    );
    console.log(`Time until execution: ${timeUntilExecution}ms`);

    const timeout = setTimeout(async () => {
      try {
        await this.executeScheduledJob(data);
        console.log(
          `Project ${projectId} completed successfully at ${new Date().toISOString()}`,
        );
      } catch (error) {
        console.error(`Error in job ${projectId}:`, error);
      } finally {
        // Clean up the job from the registry
        try {
          this.schedulerRegistry.deleteTimeout(projectId);
        } catch (e) {
          // Project may already be removed
        }
      }
    }, timeUntilExecution);

    this.schedulerRegistry.addTimeout(projectId, timeout);

    return projectId;
  }

  async executeScheduledJob(data: any): Promise<void> {
    // Check what type of action needs to be performed
    if (!data || !data.action) {
      console.error('Invalid data payload for scheduled job:', data);

      return;
    }

    const { action, candidateProfileDataNodeObj, candidateJob, apiToken } =
      data;

    console.log(
      `Executing scheduled job: ${action} at ${new Date().toISOString()}`,
    );

    try {
      const updateChatService = UpdateChat.create(
        this.workspaceQueryService,
        this.staticGraphQLService,
      );
      const phoneNumber =
        '91' + candidateProfileDataNodeObj?.phones.primaryPhoneNumber;

      switch (action) {
        case 'firstInterviewReminder':
          await updateChatService.createInterimChatQueue(
            'firstInterviewReminder',
            phoneNumber,
            apiToken,
          );
          console.log(
            `Sent first interview reminder to ${candidateProfileDataNodeObj?.name?.firstName}`,
          );
          break;

        case 'secondInterviewReminder':
          await updateChatService.createInterimChatQueue(
            'secondInterviewReminder',
            phoneNumber,
            apiToken,
          );
          console.log(
            `Sent second interview reminder to ${candidateProfileDataNodeObj?.name?.firstName}`,
          );
          break;

        case 'closeMeetingStatus':
          await updateChatService.updateMeetingStatusAfterCompletion(
            candidateProfileDataNodeObj,
            apiToken,
          );
          console.log(
            `Closed meeting status for ${candidateProfileDataNodeObj?.name?.firstName}`,
          );
          break;
        default:
          console.warn(`Unknown action type: ${action}`);
      }
    } catch (error) {
      console.error(`Error executing scheduled project(${action}):`, error);
    }
  }

  cancelScheduledJob(projectId: string): boolean {
    try {
      this.schedulerRegistry.deleteTimeout(projectId);
      console.log(`Successfully canceled job ${projectId}`);

      return true;
    } catch (error) {
      console.error(`Failed to cancel job ${projectId}:`, error);

      return false;
    }
  }
}
