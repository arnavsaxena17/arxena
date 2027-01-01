import { Injectable, Logger } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';

import { randomUUID } from 'crypto';
import { mkdir, writeFile } from 'fs/promises';
import { join, resolve } from 'path';

import { parseCandidateFlags } from 'twenty-shared';
import { DataSource } from 'typeorm';

import { getWhatsappRecipient } from 'src/engine/core-modules/arx-chat/utils/whatsapp-recipient.util';
import { FilterCandidates } from 'src/engine/core-modules/arx-chat/services/candidate-engagement/filter-candidates';
import { IncomingWhatsappMessages } from 'src/engine/core-modules/arx-chat/services/whatsapp-api/incoming-messages';
import { WorkspaceMemberArxService } from 'src/engine/core-modules/arx-chat/services/workspace-member-arx.service';
import {
  MessagingChannel,
  messagingChannelEquals,
} from 'src/engine/core-modules/arx-chat/utils/messaging-channel.util';
import { InjectCacheStorage } from 'src/engine/core-modules/cache-storage/decorators/cache-storage.decorator';
import { CacheStorageService } from 'src/engine/core-modules/cache-storage/services/cache-storage.service';
import { CacheStorageNamespace } from 'src/engine/core-modules/cache-storage/types/cache-storage-namespace.enum';
import { StaticGraphQLService } from 'src/engine/core-modules/graphql/static-graphql.service';
import { InjectMessageQueue } from 'src/engine/core-modules/message-queue/decorators/message-queue.decorator';
import { MessageQueue } from 'src/engine/core-modules/message-queue/message-queue.constants';
import { MessageQueueService } from 'src/engine/core-modules/message-queue/services/message-queue.service';
import { OutreachInboundReplyWindowService } from 'src/engine/core-modules/outreach-command/jobs/outreach-inbound-reply-window.job';
import { WorkspaceQueryService } from 'src/engine/core-modules/workspace-modifications/workspace-modifications.service';
import { getWorkspaceSchemaName } from 'src/engine/workspace-datasource/utils/get-workspace-schema-name.util';

// tmp/agent-runs at the repo root: run output is gitignored there
const CHAT_EXPORT_DIRECTORY = resolve(
  process.cwd(),
  '../../tmp/agent-runs/candidate-chat-exports',
);

// What a candidate nobody has written to yet carries
const NEVER_CONTACTED_FLAGS = {
  stopChat: false,
  startChat: false,
  engagementStatus: false,
  startVideoInterviewChat: false,
  startMeetingSchedulingChat: false,
};

export type SimulateCandidateReplyResult = {
  candidateId: string;
  projectId: string;
  messageId: string | null;
  queued: boolean;
};

// Plays the candidate half of a conversation without a real transport. The
// reply goes through createAndUpdateIncomingCandidateChatMessage, which is the
// same entry point every inbound webhook uses, so the transcript, the chat
// counts and the candidate lane's engagement trigger all behave as they would
// for a real message.
//
// Pair it with CHAT_SIMULATION=true so the outbound half is captured instead of
// sent, and a scripted conversation stays entirely inside the CRM.
@Injectable()
export class CandidateChatSimulatorService {
  private readonly logger = new Logger(CandidateChatSimulatorService.name);

  constructor(
    private readonly workspaceQueryService: WorkspaceQueryService,
    private readonly staticGraphQLService: StaticGraphQLService,
    @InjectMessageQueue(MessageQueue.engagedCandidateProcessingQueue)
    private readonly engagedCandidateMessageQueueService: MessageQueueService,
    @InjectMessageQueue(MessageQueue.candidateEngagementQueue)
    private readonly candidateEngagementQueueService: MessageQueueService,
    @InjectMessageQueue(MessageQueue.delayedJobsQueue)
    private readonly delayedJobsQueueService: MessageQueueService,
    private readonly inboundReplyWindowService: OutreachInboundReplyWindowService,
    @InjectDataSource()
    private readonly dataSource: DataSource,
    @InjectCacheStorage(CacheStorageNamespace.EngineRecruiterAgent)
    private readonly recruiterAgentCache: CacheStorageService,
  ) {}

  // Puts a candidate back to never contacted, so the next first approach opens
  // with the template. Plain SQL on purpose: a field edit through the ORM wakes
  // the listeners that start chats.
  async resetCandidateChat({
    workspaceId,
    candidateId,
  }: {
    workspaceId: string;
    candidateId: string;
  }): Promise<{ exportPath: string; messages: number; jobs: number }> {
    const schema = getWorkspaceSchemaName(workspaceId);
    const [candidate] = await this.dataSource.query(
      `SELECT * FROM "${schema}"."_candidate" WHERE id = $1 AND "deletedAt" IS NULL`,
      [candidateId],
    );

    if (!candidate) {
      throw new Error(`Candidate ${candidateId} not found`);
    }

    const messages: Array<{ createdAt: Date }> = await this.dataSource.query(
      `SELECT * FROM "${schema}"."_chatMessage" WHERE "candidateId" = $1 ORDER BY "createdAt"`,
      [candidateId],
    );
    // A CV sent in the chat is filed on the candidate and on the person
    const attachments: Array<{ id: string }> = messages[0]
      ? await this.dataSource.query(
          `SELECT * FROM "${schema}".attachment
           WHERE "targetCandidateId" = $1 AND "deletedAt" IS NULL AND "createdAt" >= $2`,
          [candidateId, messages[0].createdAt],
        )
      : [];

    await mkdir(CHAT_EXPORT_DIRECTORY, { recursive: true });

    const exportPath = join(
      CHAT_EXPORT_DIRECTORY,
      `${candidateId}-${new Date().toISOString().replace(/[:.]/g, '-')}.json`,
    );

    await writeFile(
      exportPath,
      JSON.stringify({ candidate, messages, attachments }, null, 2),
    );

    // Before the records: a job that runs halfway would write them back. A job
    // that is running now cannot be removed and fails the reset here.
    const jobs = await this.removeCandidateJobs(candidateId);

    // Or a new reminder for the same minute counts as already queued
    await this.recruiterAgentCache.flushByPattern(
      `candidate-wake-*:${candidateId}:*`,
    );
    await this.inboundReplyWindowService.clearInboundWindow(
      workspaceId,
      candidateId,
    );

    const answerKeys = (
      parseCandidateFlags(candidate.candidateFlags)?.screeningAnswers ?? []
    ).map(({ questionId }) => questionId);

    await this.dataSource.transaction(async (manager) => {
      await manager.query(
        `UPDATE "${schema}".attachment SET "deletedAt" = now() WHERE id = ANY($1::uuid[])`,
        [attachments.map(({ id }) => id)],
      );
      await manager.query(
        `DELETE FROM "${schema}"."_chatMessage" WHERE "candidateId" = $1`,
        [candidateId],
      );
      await manager.query(
        `UPDATE "${schema}"."_candidate"
         SET "candidateFlags" = $2::jsonb,
             "candConversationStatus" = 'NOT_CONTACTED',
             "chatCount" = NULL,
             "outreachAnalytics" = NULL,
             "outreachSequenceStage" = NULL,
             "otherFields" = "otherFields" - $3::text[]
         WHERE id = $1`,
        [candidateId, JSON.stringify(NEVER_CONTACTED_FLAGS), answerKeys],
      );
    });

    this.logger.log(
      `Reset the chat of candidate ${candidateId}: ${messages.length} messages exported to ${exportPath}, ${jobs} jobs removed`,
    );

    return { exportPath, messages: messages.length, jobs };
  }

  private async removeCandidateJobs(candidateId: string): Promise<number> {
    let removed = 0;

    for (const queue of [
      this.engagedCandidateMessageQueueService,
      this.candidateEngagementQueueService,
      this.delayedJobsQueueService,
    ]) {
      const jobs = await queue.getInFlightJobs<{ candidateId?: string }>();

      for (const job of jobs) {
        if (job.id && job.data?.candidateId === candidateId) {
          await queue.removeJob(job.id);
          removed++;
        }
      }
    }

    return removed;
  }

  async simulateCandidateReply({
    candidateId,
    message,
    apiToken,
    queue,
  }: {
    candidateId: string;
    message: string;
    apiToken: string;
    queue: boolean;
  }): Promise<SimulateCandidateReplyResult> {
    const candidate = await new FilterCandidates(
      this.workspaceQueryService,
      this.staticGraphQLService,
    ).getCandidateDetailsById(candidateId, apiToken);

    if (!candidate?.id) {
      throw new Error(`Candidate ${candidateId} not found`);
    }

    const candidateJob = candidate.project;

    if (!candidateJob?.id) {
      throw new Error(`Candidate ${candidateId} has no linked project`);
    }

    const workspaceMember = await new WorkspaceMemberArxService(
      this.staticGraphQLService,
    ).getByProject(candidateJob, apiToken);

    if (!workspaceMember) {
      throw new Error(`Project ${candidateJob.id} has no recruiter`);
    }

    // Same direction rules the real inbound paths use, so the stored row is
    // indistinguishable from a webhook-delivered one.
    const isLinkedin = messagingChannelEquals(
      candidate.messagingChannel,
      MessagingChannel.LINKEDIN_CONNECT,
    );

    const phoneNumberFrom = isLinkedin
      ? (candidate.people?.linkedinLink?.primaryLinkUrl ?? '')
      : getWhatsappRecipient(candidate.people?.phones) ||
        (candidate.people?.phones?.primaryPhoneNumber ?? '');

    const incomingMessages = new IncomingWhatsappMessages(
      this.workspaceQueryService,
      this.staticGraphQLService,
      this.engagedCandidateMessageQueueService,
    );

    const result =
      await incomingMessages.createAndUpdateIncomingCandidateChatMessage(
        {
          chatReply: message,
          whatsappDeliveryStatus: 'delivered',
          phoneNumberFrom,
          externalMessageId: `simulated_in_${randomUUID()}`,
          messageType: isLinkedin ? 'linkedin' : 'whatsapp-unipile',
          isFromMe: false,
        },
        candidate,
        candidateJob,
        apiToken,
        queue,
      );

    this.logger.log(
      `Simulated candidate reply for ${candidateId} (project ${candidateJob.id}, queued=${queue})`,
    );

    return {
      candidateId,
      projectId: candidateJob.id,
      messageId: result?.id ?? null,
      queued: queue,
    };
  }
}
