import { Injectable, Logger } from '@nestjs/common';
import { getWhatsappRecipient } from 'src/engine/core-modules/arx-chat/utils/whatsapp-recipient.util';
import { CandidateEngagementArx } from 'src/engine/core-modules/arx-chat/services/candidate-engagement/candidate-engagement';
import { FilterCandidates } from 'src/engine/core-modules/arx-chat/services/candidate-engagement/filter-candidates';
import { WorkspaceMemberUnipileService } from 'src/engine/core-modules/arx-chat/services/workspace-member-unipile.service';
import { CalendarEmailService } from 'src/engine/core-modules/arx-chat/utils/calendar-email';
import { isChatKilled } from 'src/engine/core-modules/arx-chat/utils/chat-kill-switch.util';
import {
  MessagingChannel,
  messagingChannelEquals,
} from 'src/engine/core-modules/arx-chat/utils/messaging-channel.util';
import { StaticGraphQLService } from 'src/engine/core-modules/graphql/static-graphql.service';
import { getCandidateLane } from 'src/engine/core-modules/recruiter-agent/utils/candidate-lane-registry.util';
import { INTERVIEW_REMINDER_1H_PROMPT } from 'src/engine/core-modules/recruiter-agent/utils/candidate-lane.util';
import {
  getCandidateSendDelayMs,
  resolveCandidateTimeZone,
} from 'src/engine/core-modules/arx-chat/utils/candidate-send-window.util';
import {
  type CandidateNode,
  ChatControlsObjType,
  getCandidateChatControlValue,
  isCandidateFlagTrue,
} from 'twenty-shared';
import {
  DEFAULT_CHAT_FLOW_ORDER,
  determineActiveChatControl,
  normalizeChatControlType,
  resolveInterimChatControl,
} from 'src/engine/core-modules/arx-chat/services/candidate-engagement/resolve-interim-chat-control.util';
import { Process } from '../../../message-queue/decorators/process.decorator';
import { Processor } from '../../../message-queue/decorators/processor.decorator';
import { InjectMessageQueue } from '../../../message-queue/decorators/message-queue.decorator';
import { MessageQueue } from '../../../message-queue/message-queue.constants';
import { MessageQueueService } from '../../../message-queue/services/message-queue.service';
import { WorkspaceQueryService } from '../../../workspace-modifications/workspace-modifications.service';
import { runInChatSimulation } from 'src/engine/core-modules/whatsapp-agent/whatsapp-simulation-context';
import { isChatSimulationEnabled } from 'src/engine/core-modules/arx-chat/utils/chat-simulation.util';

export interface EngagedCandidateJobData {
  candidateId: string;
  workspaceId: string;
  timestamp: number;
  messageId?: string;
  interimChat?: string;
  apiToken?: string;
  chatControlType?: string;
  isIncomingMessage?: boolean; // Flag to distinguish incoming vs outgoing messages
  /** Delay in minutes after last message before processing. From job.engagementProcessingDelayMinutes; default 2. */
  slidingWindowDelayMinutes?: number;
  /** Skip debounce; inbound grouping already flushed via Redis delayed job. */
  processImmediately?: boolean;
  /** The lane turn this interim prompt belongs to, so the agent can ask what became of it. */
  laneTurnId?: string;
  // Simulator mode: the lab is the transport, so the job runs in the lab
  // context and its outbound is captured instead of sent.
  simulation?: boolean;
  phone?: string | null;
  // Waited for the candidate's morning, so its token may have expired
  wasHeldOvernight?: boolean;
}

const PROCESSING_TIMEOUT_MS = 5 * 60 * 1000; // 5 minutes timeout per candidate

// Messages held overnight go out over the first half hour, not all at 07:00
const MORNING_SPREAD_MS = 30 * 60 * 1000;

@Injectable()
@Processor(MessageQueue.engagedCandidateProcessingQueue)
export class EngagedCandidateProcessor {
  private readonly logger = new Logger(EngagedCandidateProcessor.name);

  constructor(
    private readonly workspaceQueryService: WorkspaceQueryService,
    private readonly staticGraphQLService: StaticGraphQLService,
    private readonly workspaceMemberUnipileService: WorkspaceMemberUnipileService,
    private readonly calendarEmailService: CalendarEmailService,
    @InjectMessageQueue(MessageQueue.engagedCandidateProcessingQueue)
    private readonly messageQueueService: MessageQueueService,
  ) {
    this.logger.log('EngagedCandidateProcessor initialized');
  }

  @Process(EngagedCandidateProcessor.name)
  async handle(jobData: EngagedCandidateJobData): Promise<void> {
    const {
      candidateId,
      workspaceId,
      timestamp,
      messageId,
      interimChat,
      apiToken,
      chatControlType,
      isIncomingMessage,
      laneTurnId,
    } = jobData;

    // Kill switch: drain queued engagement jobs to a no-op instead of firing
    // sends when the switch is flipped back off.
    if (isChatKilled('outbound') || isChatKilled('inbound')) {
      this.logger.warn(
        `CHAT_KILL_SWITCH active: dropping engaged candidate job for ${candidateId}`,
      );

      return;
    }

    this.logger.log(
      `🚀 PROCESSING ENGAGED CANDIDATE QUEUE JOB: ${candidateId} from workspace ${workspaceId} at ${new Date(timestamp).toISOString()}`,
    );
    this.logger.log(`Job data: ${JSON.stringify(jobData, null, 2)}`);

    try {
      // Validate inputs
      if (!candidateId || !workspaceId) {
        throw new Error(
          `Invalid job data: candidateId=${candidateId}, workspaceId=${workspaceId}`,
        );
      }

      const simulation = jobData.simulation === true || isChatSimulationEnabled();
      const run = (callback: () => Promise<void>) =>
        simulation
          ? runInChatSimulation(callback, { phone: jobData.phone ?? null })
          : callback();

      // If this is an interim chat queue job, handle the heavy operations here
      if (interimChat && apiToken) {
        this.logger.log(
          `📝 Handling interim chat queue for candidate ${candidateId} with message: ${interimChat}`,
        );
        await run(() =>
          this.handleInterimChatQueue(
            candidateId,
            workspaceId,
            interimChat,
            apiToken,
            chatControlType,
            laneTurnId,
            jobData,
          ),
        );
        return;
      }

      this.logger.log(
        `Processing engaged candidate ${candidateId} immediately (inbound grouping uses Redis delayed flush)`,
      );
      await run(() =>
        this.processCandidateEngagement(
          candidateId,
          workspaceId,
          isIncomingMessage,
          jobData,
        ),
      );
    } catch (error) {
      this.logger.error(
        `Error handling engaged candidate job for ${candidateId}:`,
        error,
      );
      throw error;
    }
  }

  private async handleInterimChatQueue(
    candidateId: string,
    workspaceId: string,
    interimChat: string,
    requestApiToken: string,
    chatControlType: string = 'startChat',
    laneTurnId: string | undefined,
    jobData: EngagedCandidateJobData,
  ): Promise<void> {
    this.logger.log(
      `Handling interim chat queue for candidate ${candidateId} with message: ${interimChat} and chat control: ${chatControlType}`,
    );

    try {
      const apiToken = jobData.wasHeldOvernight
        ? ((await this.getWorkspaceApiToken(workspaceId)) ?? requestApiToken)
        : requestApiToken;

      // Step 0: Get workspace ID from token (moved from main thread)
      let actualWorkspaceId = workspaceId;
      if (workspaceId === 'TBD') {
        actualWorkspaceId =
          await this.workspaceQueryService.getWorkspaceIdFromToken(apiToken);
        if (!actualWorkspaceId) {
          this.logger.error('No workspace ID found for queuing candidate');
          return;
        }
        this.logger.log(
          `Resolved workspace ID: ${actualWorkspaceId} for candidate ${candidateId}`,
        );
      }

      // Import required services
      const { FilterCandidates } =
        await import('src/engine/core-modules/arx-chat/services/candidate-engagement/filter-candidates');
      const { WorkspaceMemberArxService } =
        await import('src/engine/core-modules/arx-chat/services/workspace-member-arx.service');
      const { EngagedCandidateQueueService } =
        await import('src/engine/core-modules/arx-chat/services/candidate-engagement/engaged-candidate-queue.service');
      const { CandidateEngagementArx } =
        await import('src/engine/core-modules/arx-chat/services/candidate-engagement/candidate-engagement');

      // Step 1: Create chat control (moved from main thread)
      const candidateEngagement = CandidateEngagementArx.create(
        this.workspaceQueryService,
        this.staticGraphQLService,
        this.workspaceMemberUnipileService,
        this.calendarEmailService,
      );

      // The night run switched the stage on. Off now means the recruiter
      // cancelled it overnight, and the next step would switch it back on.
      if (jobData.wasHeldOvernight) {
        const heldCandidate = await new FilterCandidates(
          this.workspaceQueryService,
          this.staticGraphQLService,
        ).getCandidateDetailsById(candidateId, apiToken);

        if (
          !getCandidateChatControlValue(
            heldCandidate,
            normalizeChatControlType(chatControlType),
          )
        ) {
          this.logger.log(
            `Stage ${chatControlType} was cancelled overnight for candidate ${candidateId}, dropping the held message`,
          );
          await this.settleLaneTurn(
            actualWorkspaceId,
            candidateId,
            laneTurnId,
            'failed',
            'The stage was cancelled before the message went out.',
          );
          return;
        }
      }

      const chatControl = {
        chatControlType: chatControlType as any,
      };

      this.logger.log(
        `Creating chat control for candidate ${candidateId} with type: ${chatControlType}`,
      );
      const chatControlResponse = await candidateEngagement.createChatControl(
        candidateId,
        chatControl,
        apiToken,
      );

      this.logger.log(
        'Response from create chat control:',
        chatControlResponse,
      );

      // Step 2: Get candidate details
      const candidate = await new FilterCandidates(
        this.workspaceQueryService,
        this.staticGraphQLService,
      ).getCandidateDetailsById(candidateId, apiToken);

      if (!candidate) {
        this.logger.warn(`Candidate ${candidateId} not found`);
        return;
      }

      const candidateJob = candidate?.project;
      if (!candidateJob?.id) {
        this.logger.warn(
          `Candidate ${candidateId} has no linked project, cannot process interim chat`,
        );
        return;
      }

      // An interim prompt is a lane turn like any other: a stopped chat must
      // not be revived by a queued wake-up, an answer relay or a stage start.
      if (isCandidateFlagTrue(candidate, 'stopChat')) {
        this.logger.log(
          `Candidate ${candidateId} has stopChat enabled, dropping interim chat`,
        );
        await this.settleLaneTurn(
          actualWorkspaceId,
          candidateId,
          laneTurnId,
          'stopped',
        );
        return;
      }

      // Held before the prompt is written to the chat, so the morning run
      // starts clean and sees anything the candidate wrote overnight
      if (
        await this.holdUntilMorning(candidate, {
          ...jobData,
          workspaceId: actualWorkspaceId,
        })
      ) {
        return;
      }

      const workspaceMember = await new WorkspaceMemberArxService(
        this.staticGraphQLService,
      ).getByProject(candidateJob, apiToken);
      const chatReply = interimChat;

      // Set the appropriate message identifier based on messaging channel
      let messageFrom =
        getWhatsappRecipient(candidate?.people?.phones) ||
        (candidate?.people?.phones?.primaryPhoneNumber ?? '');
      let messageTo = workspaceMember?.phoneNumber || '';
      let messageType = 'string';

      if (
        messagingChannelEquals(
          candidate?.messagingChannel,
          MessagingChannel.LINKEDIN_CONNECT,
        )
      ) {
        messageFrom = candidate?.people?.linkedinLink?.primaryLinkUrl ?? '';
        messageTo = workspaceMember?.linkedinUrl || '';
        messageType = 'linkedin';
      }

      const whatsappIncomingMessage = {
        phoneNumberFrom: messageFrom,
        phoneNumberTo: messageTo,
        messages: [{ role: 'user', content: chatReply }],
        messageType: messageType,
      };

      // Step 3: Check for duplicates using the correct candidate we already have
      const queueService = new EngagedCandidateQueueService(
        this.workspaceQueryService,
        this.staticGraphQLService,
        undefined,
        undefined,
        undefined,
        this.workspaceMemberUnipileService,
      );

      // Use the candidate we already fetched by ID (not by phone number search)
      const candidateProfileData = candidate;
      const isDuplicate = await queueService.checkMessageDuplicateForCandidate(
        candidateProfileData,
        candidateJob,
        chatReply,
        messageFrom,
        messageTo,
        apiToken,
      );

      if (isDuplicate) {
        this.logger.log(
          `Message '${chatReply}' already exists for candidate ${candidateId} (job ${candidateJob.id}), skipping processing`,
        );
        return;
      } else {
        this.logger.log(
          `Message '${chatReply}' is new for candidate ${candidateId} (job ${candidateJob.id}), proceeding with processing`,
        );
      }

      this.logger.log(
        'This is the candidate who has sent us the message, we have to update the database that this message has been received and queue for engagement::',
        chatReply,
        'candidateProfileData',
      );

      const replyObject = {
        chatReply: chatReply,
        whatsappDeliveryStatus: 'receivedFromCandidate',
        phoneNumberFrom: messageFrom,
        externalMessageId: 'NA',
      };

      // Step 4: Use the new queue service to process all engagement operations
      const responseAfterMessageUpdate =
        await queueService.processEngagementOperations(
          replyObject,
          candidateProfileData,
          candidateJob,
          apiToken,
        );

      this.logger.log(
        'This is the response after message update::',
        'Created the interim chat message and processed engagement operations',
      );

      // Step 5: Process the candidate for engagement after message processing
      this.logger.log(
        `Processing candidate ${candidateId} for engagement after interim chat`,
      );

      const processCandidateNow = async () => {
        const chatFlowOrder =
          candidateJob.chatFlowOrder ||
          DEFAULT_CHAT_FLOW_ORDER;
        const activeChatControl = this.resolveInterimChatControl(
          candidateProfileData,
          chatFlowOrder,
          chatControlType,
        );

        if (activeChatControl) {
          this.logger.log(
            `Processing candidate ${candidateId} with chat control: ${activeChatControl.chatControlType}`,
          );

          const outcome = await candidateEngagement.processCandidate(
            candidateProfileData,
            candidateJob,
            activeChatControl,
            apiToken,
          );

          await this.settleLaneTurn(
            actualWorkspaceId,
            candidateId,
            laneTurnId,
            outcome.sent ? 'sent' : 'failed',
            outcome.reason,
          );

          this.logger.log(
            `Successfully processed candidate ${candidateId} for engagement`,
          );
        } else {
          this.logger.log(
            `No active chat control found for candidate ${candidateId}, skipping engagement`,
          );

          await this.settleLaneTurn(
            actualWorkspaceId,
            candidateId,
            laneTurnId,
            'failed',
            'No active chat stage was found for this candidate.',
          );
        }
      };

      await processCandidateNow();
    } catch (error) {
      this.logger.error(
        `Error handling interim chat queue for candidate ${candidateId}:`,
        error,
      );
      await this.settleLaneTurn(
        workspaceId,
        candidateId,
        laneTurnId,
        'failed',
        error instanceof Error ? error.message : String(error),
      );
      throw error;
    }
  }

  // The safety limit on messages we start: none from 23:00 to 07:00 where the
  // candidate is. The job goes back on the queue, so a restart keeps it, and
  // without an id: the queue drops a second pending job with the same id, which
  // would lose whatever else is asked for overnight.
  private async holdUntilMorning(
    candidate: CandidateNode,
    jobData: EngagedCandidateJobData,
  ): Promise<boolean> {
    // The lab runs at any hour. The candidate chose the interview time, and a
    // reminder that waits can arrive after it.
    if (
      isChatSimulationEnabled() ||
      jobData.interimChat === INTERVIEW_REMINDER_1H_PROMPT
    ) {
      return false;
    }

    const delayMs = getCandidateSendDelayMs({
      timeZone: resolveCandidateTimeZone(
        candidate as Parameters<typeof resolveCandidateTimeZone>[0],
      ),
    });

    if (delayMs === 0) {
      return false;
    }

    const sendDelayMs =
      delayMs + Math.floor(Math.random() * MORNING_SPREAD_MS);
    const sendAfter = new Date(Date.now() + sendDelayMs).toISOString();

    await this.messageQueueService.add<EngagedCandidateJobData>(
      EngagedCandidateProcessor.name,
      { ...jobData, wasHeldOvernight: true },
      { priority: 1, delay: sendDelayMs },
    );
    this.logger.log(
      `Night-time for candidate ${jobData.candidateId}: message held until ${sendAfter}`,
    );

    if (jobData.laneTurnId) {
      try {
        await getCandidateLane()?.markLaneTurnHeld({
          workspaceId: jobData.workspaceId,
          candidateId: jobData.candidateId,
          turnId: jobData.laneTurnId,
          sendAfter,
        });
      } catch (error) {
        // The message is already queued for the morning; failing here would
        // report it as lost
        this.logger.warn(
          `Could not mark lane turn ${jobData.laneTurnId} as held: ${error instanceof Error ? error.message : String(error)}`,
        );
      }
    }

    return true;
  }

  private async getWorkspaceApiToken(
    workspaceId: string,
  ): Promise<string | null> {
    const schema = this.workspaceQueryService.getDataSourceSchema(workspaceId);
    const apiKeys = await this.workspaceQueryService.getApiKeys(
      workspaceId,
      schema,
    );

    if (!apiKeys?.length) {
      return null;
    }

    const token =
      await this.workspaceQueryService.apiKeyService.generateApiKeyToken(
        workspaceId,
        apiKeys[0].id,
      );

    return token?.token ?? null;
  }

  // The agent holds a turn id and asks what became of it. Nothing else closes
  // that loop, so every exit from an interim prompt reports back.
  private async settleLaneTurn(
    workspaceId: string,
    candidateId: string,
    laneTurnId: string | undefined,
    outcome: 'sent' | 'failed' | 'stopped',
    error?: string,
  ): Promise<void> {
    if (!laneTurnId) {
      return;
    }

    const candidateLane = getCandidateLane();

    if (!candidateLane) {
      return;
    }

    try {
      if (outcome === 'sent') {
        await candidateLane.markLaneTurnSent({
          workspaceId,
          candidateId,
          turnId: laneTurnId,
        });
        return;
      }

      await candidateLane.markLaneTurnFailed({
        workspaceId,
        candidateId,
        turnId: laneTurnId,
        error: error ?? outcome,
      });
    } catch (settleError) {
      this.logger.warn(
        `Could not settle lane turn ${laneTurnId} for candidate ${candidateId}: ${settleError instanceof Error ? settleError.message : String(settleError)}`,
      );
    }
  }

  private async processCandidateEngagement(
    candidateId: string,
    workspaceId: string,
    isIncomingMessage: boolean = false,
    jobData: EngagedCandidateJobData,
  ): Promise<void> {
    const startTime = Date.now();
    this.logger.log(
      `Starting candidate engagement processing for candidate ${candidateId} in workspace ${workspaceId}`,
    );

    try {
      // Set up timeout for processing
      const timeoutPromise = new Promise((_, reject) => {
        setTimeout(() => {
          reject(new Error(`Timeout processing candidate ${candidateId}`));
        }, PROCESSING_TIMEOUT_MS);
      });

      const processingPromise = async () => {
        const apiToken = await this.getWorkspaceApiToken(workspaceId);

        if (!apiToken) {
          this.logger.warn(`No API token for workspace ${workspaceId}`);
          return;
        }

        // Get candidate details
        const candidate = await new FilterCandidates(
          this.workspaceQueryService,
          this.staticGraphQLService,
        ).fetchCandidateByCandidateId(candidateId, apiToken);

        if (!candidate || !candidate.project) {
          this.logger.warn(
            `Candidate ${candidateId} not found or has no active project`,
          );
          return;
        }

        // Check if candidate is still eligible for engagement
        if (isCandidateFlagTrue(candidate, 'stopChat')) {
          this.logger.log(
            `Candidate ${candidateId} has stopChat enabled, not eligible for engagement`,
          );
          return;
        }

        if (
          !isIncomingMessage &&
          !isCandidateFlagTrue(candidate, 'engagementStatus')
        ) {
          this.logger.log(
            `Candidate ${candidateId} has engagementStatus false and this is not an incoming message, not eligible for engagement`,
          );
          return;
        }

        if (isIncomingMessage) {
          this.logger.log(
            `Processing incoming message for candidate ${candidateId}, engagementStatus will be ignored`,
          );
        }

        // Process the candidate using existing engagement logic
        const candidateEngagement = CandidateEngagementArx.create(
          this.workspaceQueryService,
          this.staticGraphQLService,
          this.workspaceMemberUnipileService,
          this.calendarEmailService,
        );

        // Get the candidate's project and determine which chat controls to process
        const job = candidate.project;

        // A reply to someone who has just written goes out at any hour
        if (
          !isIncomingMessage &&
          (await this.holdUntilMorning(candidate, jobData))
        ) {
          return;
        }

        const chatFlowOrder =
          job.chatFlowOrder ||
          DEFAULT_CHAT_FLOW_ORDER;

        // Find appropriate chat control based on candidate's current state
        const activeChatControl = this.determineActiveChatControl(
          candidate,
          chatFlowOrder,
        );

        if (!activeChatControl) {
          this.logger.log(
            `No active chat control found for candidate ${candidateId}`,
          );
          return;
        }

        this.logger.log(
          `Processing candidate ${candidateId} with chat control: ${activeChatControl.chatControlType}`,
        );

        // Process the candidate with the determined chat control
        await candidateEngagement.processCandidate(
          candidate,
          job,
          activeChatControl,
          apiToken,
        );
      };

      // Race between processing and timeout
      await Promise.race([processingPromise(), timeoutPromise]);

      const endTime = Date.now();
      const processingTime = endTime - startTime;

      this.logger.log(
        `Candidate ${candidateId} processing completed in ${processingTime}ms`,
      );
    } catch (error) {
      const endTime = Date.now();
      const processingTime = endTime - startTime;

      this.logger.error(
        `Candidate ${candidateId} processing failed after ${processingTime}ms:`,
        error,
      );
      throw error;
    }
  }

  // An interim prompt names the stage it belongs to. Honouring it is what makes
  // a meeting-scheduling turn run the scheduling prompt instead of falling back
  // to the first open stage (startChat), which is what a candidate who has
  // already been screened would otherwise get.
  private resolveInterimChatControl(
    candidate: any,
    chatFlowOrder: string[],
    requestedChatControlType?: string,
  ): ChatControlsObjType | null {
    return resolveInterimChatControl(
      candidate,
      chatFlowOrder,
      requestedChatControlType,
    );
  }

  private determineActiveChatControl(
    candidate: any,
    chatFlowOrder: string[],
  ): ChatControlsObjType | null {
    return determineActiveChatControl(candidate, chatFlowOrder);
  }
}
