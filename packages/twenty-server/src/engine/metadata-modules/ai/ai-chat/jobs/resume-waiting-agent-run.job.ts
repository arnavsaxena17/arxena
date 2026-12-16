import { Logger, Scope } from '@nestjs/common';

import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';

import { Process } from 'src/engine/core-modules/message-queue/decorators/process.decorator';
import { Processor } from 'src/engine/core-modules/message-queue/decorators/processor.decorator';
import { InjectMessageQueue } from 'src/engine/core-modules/message-queue/decorators/message-queue.decorator';
import { MessageQueue } from 'src/engine/core-modules/message-queue/message-queue.constants';
import { MessageQueueService } from 'src/engine/core-modules/message-queue/services/message-queue.service';
import { WorkspaceEntity } from 'src/engine/core-modules/workspace/workspace.entity';
import { AgentChatService } from 'src/engine/metadata-modules/ai/ai-chat/services/agent-chat.service';
import { AgentChatStreamingService } from 'src/engine/metadata-modules/ai/ai-chat/services/agent-chat-streaming.service';
import { AgentChatStreamHeartbeatService } from 'src/engine/metadata-modules/ai/ai-chat/services/agent-chat-stream-heartbeat.service';
import { RESUME_WAITING_AGENT_RUN_JOB_NAME } from 'src/engine/metadata-modules/ai/ai-chat/jobs/resume-waiting-agent-run-job-name.constant';
import { type ResumeWaitingAgentRunJobData } from 'src/engine/metadata-modules/ai/ai-chat/jobs/resume-waiting-agent-run-job.types';
import { DELIVER_RESUMED_WHATSAPP_TURN_JOB_NAME } from 'src/engine/core-modules/recruiter-agent/constants/recruiter-agent-job-names.constant';
import { runInChatSimulation } from 'src/engine/core-modules/whatsapp-agent/whatsapp-simulation-context';
import { type DeliverResumedWhatsappTurnJobData } from 'src/engine/core-modules/recruiter-agent/types/recruiter-agent-job-data.type';
import { generateId } from 'ai';

@Processor({ queueName: MessageQueue.aiStreamQueue, scope: Scope.REQUEST })
export class ResumeWaitingAgentRunJob {
  private readonly logger = new Logger(ResumeWaitingAgentRunJob.name);

  constructor(
    @InjectRepository(WorkspaceEntity)
    private readonly workspaceRepository: Repository<WorkspaceEntity>,
    @InjectMessageQueue(MessageQueue.aiStreamQueue)
    private readonly messageQueueService: MessageQueueService,
    private readonly agentChatService: AgentChatService,
    private readonly agentChatStreamingService: AgentChatStreamingService,
    private readonly streamHeartbeatService: AgentChatStreamHeartbeatService,
  ) {}

  @Process(RESUME_WAITING_AGENT_RUN_JOB_NAME)
  async handle(data: ResumeWaitingAgentRunJobData): Promise<void> {
    const workspace = await this.workspaceRepository.findOne({
      where: { id: data.workspaceId },
    });

    if (!workspace) {
      return;
    }

    const streamId = generateId();

    await this.streamHeartbeatService.markClaimed(streamId);

    const resumed = await this.agentChatService.resumeWaitedToolCall({
      threadId: data.threadId,
      toolCallId: data.toolCallId,
      streamId,
      workspaceId: data.workspaceId,
    });

    if (!resumed) {
      // The thread moved on (answered, deleted, or a newer wait) while the job
      // sat in the queue, so this resume is stale and must not start a turn
      await this.streamHeartbeatService.clear(streamId);

      this.logger.log(
        `Skipped resuming thread ${data.threadId}: the wait on ${data.toolCallId} is no longer pending`,
      );

      return;
    }

    const resume = () =>
      this.agentChatStreamingService.resumeWaitingRun({
        threadId: data.threadId,
        userWorkspaceId: data.userWorkspaceId,
        workspace,
        turnId: resumed.turnId,
        streamId,
        modelId: data.modelId,
      });

    if (data.simulation) {
      await runInChatSimulation(resume, { phone: data.phone ?? null });
    } else {
      await resume();
    }

    // A WhatsApp turn has no client holding the stream open, so the resumed
    // reply has to be sent to the recruiter explicitly
    if (data.deliverToWhatsapp) {
      await this.messageQueueService
        .add<DeliverResumedWhatsappTurnJobData>(
          DELIVER_RESUMED_WHATSAPP_TURN_JOB_NAME,
          {
            workspaceId: data.workspaceId,
            userWorkspaceId: data.userWorkspaceId,
            threadId: data.threadId,
            since: new Date().toISOString(),
            simulation: data.simulation === true,
            phone: data.phone ?? null,
          },
          { id: `deliver-resumed-${data.toolCallId}` },
        )
        .catch((error: unknown) =>
          this.logger.error(
            `Could not enqueue WhatsApp delivery for thread ${data.threadId}: ${error instanceof Error ? error.message : String(error)}`,
          ),
        );
    }
  }
}
