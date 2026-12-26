import { Injectable, Logger } from '@nestjs/common';

import { randomUUID } from 'crypto';

import { getWhatsappRecipient } from 'src/engine/core-modules/arx-chat/utils/whatsapp-recipient.util';
import { FilterCandidates } from 'src/engine/core-modules/arx-chat/services/candidate-engagement/filter-candidates';
import { IncomingWhatsappMessages } from 'src/engine/core-modules/arx-chat/services/whatsapp-api/incoming-messages';
import { WorkspaceMemberArxService } from 'src/engine/core-modules/arx-chat/services/workspace-member-arx.service';
import {
  MessagingChannel,
  messagingChannelEquals,
} from 'src/engine/core-modules/arx-chat/utils/messaging-channel.util';
import { StaticGraphQLService } from 'src/engine/core-modules/graphql/static-graphql.service';
import { InjectMessageQueue } from 'src/engine/core-modules/message-queue/decorators/message-queue.decorator';
import { MessageQueue } from 'src/engine/core-modules/message-queue/message-queue.constants';
import { MessageQueueService } from 'src/engine/core-modules/message-queue/services/message-queue.service';
import { WorkspaceQueryService } from 'src/engine/core-modules/workspace-modifications/workspace-modifications.service';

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
  ) {}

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
