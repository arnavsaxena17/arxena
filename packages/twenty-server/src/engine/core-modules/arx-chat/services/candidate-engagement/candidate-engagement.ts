import {
  buildCandidateFlagsPatchUpdate,
  CandidateEdge,
  CandidateNode,
  ChatControlsObjType,
  chatControlType,
  ChatHistoryItem,
  getCandidateCustomField,
  getCandidateChatControlValue,
  getCandidateLastEngagementChatControl,
  getGraphqlToFindManyProjects,
  graphqlToFetchAllCandidateData,
  graphqlToFetchAllCandidateDataWithFieldValues,
  graphQlToFetchChatMessages,
  graphQltoUpdateOneCandidate,
  isCandidateFlagTrue,
  isChatControlCompleted,
  matchesCandidateFlagFilter,
  matchesCandidateFlagFilters,
  Project,
  ProjectEdge,
  MessageNode,
  PageInfo,
  WorkspaceMemberArxGraphqlNode,
  resolveIsOrgChartEnabledFromWorkspace,
  whatappUpdateMessageObjType,
} from 'twenty-shared';

import {
  ChatFlowConfig,
  ChatFlowConfigBuilder,
} from 'src/engine/core-modules/arx-chat/services/chat-flow-config';
import { normalizeChatControlType } from 'src/engine/core-modules/arx-chat/services/candidate-engagement/resolve-interim-chat-control.util';
import {
  MEETING_SCHEDULING_STAGE,
  START_CHAT_STAGE,
} from 'src/engine/core-modules/workspace-modifications/object-apis/data/prompts';
import { OpenAIArxMultiStepClient } from 'src/engine/core-modules/arx-chat/services/llm-agents/arx-multi-step-client';
import { PromptingAgents } from 'src/engine/core-modules/arx-chat/services/llm-agents/prompting-agents';
import { TimeManagement } from 'src/engine/core-modules/arx-chat/services/time-management';
import { WorkspaceMemberUnipileService } from 'src/engine/core-modules/arx-chat/services/workspace-member-unipile.service';
import { GoogleSheetsService } from 'src/engine/core-modules/google-sheets/google-sheets.service';
import { WorkspaceQueryService } from 'src/engine/core-modules/workspace-modifications/workspace-modifications.service';

import { Injectable, Optional } from '@nestjs/common';
import axios from 'axios';
import { sortCandidatesByLatestChatMessage } from 'src/engine/core-modules/arx-chat/utils/arx-chat-agent-utils';
import { CalendarEmailService } from 'src/engine/core-modules/arx-chat/utils/calendar-email';
import { type CandidateChatSendOutcome } from 'src/engine/core-modules/arx-chat/utils/candidate-chat-send-outcome.util';
import {
  MessagingChannel,
  messagingChannelEquals,
  toMessagingChannelTransportKey,
} from 'src/engine/core-modules/arx-chat/utils/messaging-channel.util';
import { StaticGraphQLService } from 'src/engine/core-modules/graphql/static-graphql.service';
import { v4 as uuidv4 } from 'uuid';
import { WorkspaceMemberArxService } from '../workspace-member-arx.service';
import { CandidateEngagementDataUpdateService } from './candidate-engagement-data-update.service';
import { FilterCandidates } from './filter-candidates';

@Injectable()
export class CandidateEngagementArx {
  private chatFlowConfigBuilder: ChatFlowConfigBuilder;
  constructor(
    private readonly workspaceQueryService: WorkspaceQueryService,
    private readonly staticGraphQLService: StaticGraphQLService,
    @Optional()
    private readonly dataUpdateService?: CandidateEngagementDataUpdateService,
    @Optional()
    private readonly workspaceMemberUnipileService?: WorkspaceMemberUnipileService,
    @Optional()
    private readonly calendarEmailService?: CalendarEmailService,
  ) {
    this.chatFlowConfigBuilder = new ChatFlowConfigBuilder(
      workspaceQueryService,
      staticGraphQLService,
    );
  }

  // Static factory method for backward compatibility
  static create(
    workspaceQueryService: WorkspaceQueryService,
    staticGraphQLService: StaticGraphQLService,
    workspaceMemberUnipileService?: WorkspaceMemberUnipileService,
  ): CandidateEngagementArx {
    const instance = new CandidateEngagementArx(
      workspaceQueryService,
      staticGraphQLService,
      undefined,
      workspaceMemberUnipileService,
    );
    return instance;
  }

  async getSystemPrompt(
    candidate: CandidateNode,
    candidateJob: Project,
    chatControl: ChatControlsObjType,
    apiToken: string,
  ) {
    console.log('This is the chatControl:', chatControl);
    const promptingAgents = new PromptingAgents(
      this.workspaceQueryService,
      this.staticGraphQLService,
    );

    switch (chatControl.chatControlType) {
      case 'startChat':
        return promptingAgents.getCandidateChatPrompt(
          candidate,
          candidateJob,
          START_CHAT_STAGE,
          apiToken,
        );
      case 'startMeetingSchedulingChat':
        return promptingAgents.getCandidateChatPrompt(
          candidate,
          candidateJob,
          MEETING_SCHEDULING_STAGE,
          apiToken,
        );
      default:
        // Falling back to startChat silently ran the wrong prompt for a stage
        // the lane did not know; the turn is better failed than mis-scripted
        throw new Error(
          `No system prompt for chat control "${chatControl.chatControlType}"`,
        );
    }
  }

  async getChatTemplateFromChatControls(
    chatControl: ChatControlsObjType,
    sortedMessagesList: MessageNode[],
    candidateJob: Project,
    candidate: CandidateNode,
    apiToken: string,
    chatReply: chatControlType,
    workspaceMember: WorkspaceMemberArxGraphqlNode,
    chatFlowConfigObj: Record<string, ChatFlowConfig>,
  ) {
    const config = chatFlowConfigObj[chatReply].templateConfig;
    const isFirstMessage = candidate?.chatMessages?.edges.length === 0;
    const messageSetup = config.messageSetup(isFirstMessage);
    const chatHistory = sortedMessagesList[0]?.messageObj || [];
    if (messageSetup.requiresSystemPrompt) {
      const SYSTEM_PROMPT = await this.getSystemPrompt(
        candidate,
        candidateJob,
        chatControl,
        apiToken,
      );
      chatHistory.push({ role: 'system', content: SYSTEM_PROMPT });
    }
    chatHistory.push({ role: 'user', content: messageSetup.userContent });

    const whatsappTemplate =
      candidate?.whatsappProvider || config.defaultTemplate;

    let messageFrom: string = '';
    if (
      messagingChannelEquals(
        candidate?.messagingChannel,
        MessagingChannel.LINKEDIN_CONNECT,
        MessagingChannel.LINKEDIN_SOCK,
      )
    ) {
      messageFrom = candidate?.people?.linkedinLink?.primaryLinkUrl ?? '';
    } else if (candidate?.people?.phones?.primaryPhoneNumber) {
      messageFrom =
        candidate.people.phones.primaryPhoneNumber.length == 10
          ? '91' + candidate.people.phones.primaryPhoneNumber
          : candidate.people.phones.primaryPhoneNumber;
    } else {
      console.warn('No phone number found for candidate, using empty string');
      messageFrom = '';
    }

    let messageTo: string = workspaceMember.phoneNumber ?? '';
    console.log('This is workspace member:', workspaceMember);

    if (
      messagingChannelEquals(
        candidate?.messagingChannel,
        MessagingChannel.LINKEDIN_CONNECT,
        MessagingChannel.LINKEDIN_SOCK,
      )
    ) {
      messageTo = workspaceMember.linkedinUrl || '';
    } else {
      messageTo = workspaceMember.phoneNumber ?? '';
    }

    console.log(
      'This is the messaging channel ::',
      candidate?.messagingChannel,
    );
    console.log(
      'This is the whatsapp provider ::',
      candidate?.whatsappProvider,
    );

    const whatappUpdateMessageObj: whatappUpdateMessageObjType = {
      id: uuidv4(),
      candidateProfile: candidate,
      candidateFirstName: candidate?.name,
      phoneNumberFrom: messageFrom,
      whatsappMessageType: whatsappTemplate,
      phoneNumberTo: messageTo,
      messages: [{ content: chatReply }],
      lastEngagementChatControl: chatControl.chatControlType,
      messageType: 'candidateMessage',
      messageObj: chatHistory,
      whatsappDeliveryStatus: 'startChatTriggered',
      externalMessageId: 'NA',
      typeOfMessage:
        toMessagingChannelTransportKey(candidate?.messagingChannel) ||
        process.env.DEFAULT_WHATSAPP_CLIENT ||
        'baileys',
    };

    return whatappUpdateMessageObj;
  }

  async createAndUpdateCandidateStartChatChatMessage(
    chatReply: chatControlType,
    candidate: CandidateNode,
    candidateJob: Project,
    chatControl: ChatControlsObjType,
    apiToken: string,
    chatFlowConfigObj,
  ) {
    console.log('Creating and updating candidate start chat messages');

    // For LinkedIn candidates, we should allow startChat even without phone number
    if (
      !candidate?.people?.phones?.primaryPhoneNumber &&
      !messagingChannelEquals(
        candidate.messagingChannel,
        MessagingChannel.LINKEDIN_CONNECT,
      )
    ) {
      console.log(
        'Phone number from is empty, returning empty candidate profile object',
      );
      return;
    }

    const workspaceMember = await new WorkspaceMemberArxService(
      this.staticGraphQLService,
    ).getByProject(candidateJob as Project, apiToken);
    if (!workspaceMember) {
      console.warn('Workspace member not found for job, skipping chat');
      return;
    }

    const candidateId = candidate?.id || '';
    console.log('candidateId::', candidateId);
    if (candidateId && chatReply === 'startChat') {
      const companyName = getCandidateCustomField(
        candidate,
        'job_company_name',
      );
      const jobTitle = getCandidateCustomField(candidate, 'job_name');
      console.log('companyName in google contacts::', companyName);
      console.log('jobTitle in google contacts::', jobTitle);
    }

    console.log('Candidate ID to start chat::', candidateId);
    const messagesList: MessageNode[] = await new FilterCandidates(
      this.workspaceQueryService,
      this.staticGraphQLService,
    ).fetchAllChatMessages(candidateId, apiToken);
    console.log('messagesList::', messagesList);
    const sortedMessagesList: MessageNode[] = messagesList.sort(
      (a, b) =>
        new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime(),
    );
    const whatappUpdateMessageObj = await this.getChatTemplateFromChatControls(
      chatControl,
      sortedMessagesList,
      candidateJob,
      candidate,
      apiToken,
      chatReply,
      workspaceMember,
      chatFlowConfigObj,
    );

    await (
      this.dataUpdateService ??
      new CandidateEngagementDataUpdateService(
        this.workspaceQueryService,
        this.staticGraphQLService,
      )
    ).updateCandidateEngagementDataInTable(
      candidate,
      whatappUpdateMessageObj,
      apiToken,
    );
  }

  async processCandidate(
    candidate: CandidateNode,
    candidateJob: Project,
    chatControl: ChatControlsObjType,
    apiToken: string,
  ): Promise<CandidateChatSendOutcome> {
    console.log(
      'Engagement Type for the candidate ::',
      candidate.name,
      'for chat control::',
      chatControl.chatControlType,
    );
    try {
      const candidateId = candidate?.id || '';
      const messagesList: MessageNode[] = await new FilterCandidates(
        this.workspaceQueryService,
        this.staticGraphQLService,
      ).fetchAllChatMessages(candidateId, apiToken);

      console.log(
        'the number of messages in the message list is::',
        messagesList.length,
      );
      const mostRecentMessageArr: ChatHistoryItem[] = new FilterCandidates(
        this.workspaceQueryService,
        this.staticGraphQLService,
      ).getMostRecentMessageFromMessagesList(messagesList);

      // if (mostRecentMessageArr?.length > 0) {
      console.log(
        'Taking MULTI Step Client for - Prompt Engineering type:',
        process.env.PROMPT_ENGINEERING_TYPE,
        'for candidate::',
        candidate.name,
      );

      return await new OpenAIArxMultiStepClient(
        candidate,
        this.workspaceQueryService,
        this.staticGraphQLService,
        this.workspaceMemberUnipileService,
        this.calendarEmailService,
      ).createCompletion(
        mostRecentMessageArr,
        candidateJob as Project,
        chatControl,
        apiToken,
      );
      // } else {
      //   console.log(
      //     'mostRecentMessageArr?.length is not greater than 0, hence no engagement:: (length)::',
      //     mostRecentMessageArr?.length,
      //   );
      // }
    } catch (error) {
      console.log('This is the error in processCandidate', error);

      return {
        sent: false,
        reason:
          error instanceof Error
            ? error.message
            : 'Error processing the candidate chat',
      };
    }
  }
  private async checkForStageTransitions(
    candidate: any,
    chatFlowOrder: string[],
    apiToken: string,
  ): Promise<boolean> {
    for (let i = 0; i < chatFlowOrder.length - 1; i++) {
      const currentStage = chatFlowOrder[i];
      const nextStage = chatFlowOrder[i + 1];

      // Check if current stage is completed but next stage hasn't started
      const isCurrentStageCompleted =
        candidate[`${currentStage}Completed`] === true;
      const hasNextStageStarted = candidate[nextStage] === true;

      if (isCurrentStageCompleted && !hasNextStageStarted) {
        // Create the next stage's chat control. A project not yet folded may
        // still name the retired video stage; it runs as startChat now.
        await this.createChatControl(
          candidate.id,
          { chatControlType: normalizeChatControlType(nextStage) },
          apiToken,
        );
        return true;
      }
    }

    return false;
  }

  private async fetchCandidateById(
    candidateId: string,
    apiToken: string,
  ): Promise<any> {
    const response = await this.staticGraphQLService.executeGraphQL(
      graphqlToFetchAllCandidateData,
      {
        filter: {
          id: {
            eq: candidateId,
          },
        },
      },
      apiToken,
    );

    const candidates = response?.data?.data?.candidates as
      | {
          edges: CandidateEdge[];
          pageInfo: PageInfo;
        }
      | undefined;

    return candidates?.edges[0]?.node;
  }

  private async fetchRecentMessages(
    startTime: Date,
    endTime: Date,
    apiToken: string,
  ) {
    console.log('Fetching recent messages from startTime to endTime');
    const graphqlQueryObj = JSON.stringify({
      query: graphQlToFetchChatMessages,
      variables: {
        filter: {
          createdAt: {
            gte: startTime.toISOString(),
            lte: endTime.toISOString(),
          },
        },
      },
    });

    console.log(
      'The value of startTime.toISOString():',
      startTime.toISOString(),
    );
    console.log('The value of endTime.toISOString()():', endTime.toISOString());

    const response = await this.staticGraphQLService.executeGraphQL(
      graphQlToFetchChatMessages,
      {
        filter: {
          createdAt: {
            gte: startTime.toISOString(),
            lte: endTime.toISOString(),
          },
        },
      },
      apiToken,
    );

    // console.log(
    //   'Number of messages in fetchRe centMessages::',
    //   response?.data?.data?.chatMessages?.edges.length,
    // );

    const messages = response?.data?.data?.chatMessages as
      | {
          edges: MessageNode[];
          pageInfo: PageInfo;
        }
      | undefined;

    // console.log("This is the response from cre atedAt::", response?.data?.data?.chatMessages?.edges.map((message) => message.node.createdAt));
    return messages?.edges || [];
  }

  private groupMessagesByJob(messages: any[]): Map<string, any[]> {
    const messagesByJob = new Map();

    for (const message of messages) {
      const projectId = message.node.projectId;

      if (!messagesByJob.has(projectId)) {
        messagesByJob.set(projectId, []);
      }
      messagesByJob.get(projectId).push(message);
    }

    return messagesByJob;
  }

  async makeUpdatesonChats(
    apiToken: string,
  ): Promise<{ candidateIds: string[]; projectIds: string[] }> {
    console.log('Going to make updates on chats');
    try {
      const timeWindow =
        TimeManagement.timeDifferentials
          .timeDifferentialinMinutesForCheckingCandidateIdsForLastHowManyHoursOfMessagesToFetchForToMakingUpdatesOnChatsForNextChatControls;
      const endTime = new Date();
      const startTime = new Date(endTime.getTime() - timeWindow * 60 * 1000);

      const messages = await this.fetchRecentMessages(
        startTime,
        endTime,
        apiToken,
      );

      console.log('Number of messages::', messages.length);
      const messagesByJob = this.groupMessagesByJob(messages);

      console.log('Number of Projects::', messagesByJob.size);

      const eligibleCandidates = new Set<string>();
      const eligibleJobs = new Set<string>();
      const processedCandidates = new Set<string>();

      for (const [projectId, jobMessages] of messagesByJob.entries()) {
        const job = await new FilterCandidates(
          this.workspaceQueryService,
          this.staticGraphQLService,
        ).fetchJobById(projectId, apiToken);

        const chatFlowOrder =
          job?.chatFlowOrder ||
          this.chatFlowConfigBuilder.getDefaultChatFlowOrder();

        // Get unique candidate IDs for this job
        const candidateIds = [
          ...new Set(jobMessages.map((message) => message.node.candidate.id)),
        ];
        const projectIds = await new FilterCandidates(
          this.workspaceQueryService,
          this.staticGraphQLService,
        ).getProjectIdsFromCandidateIds(candidateIds, apiToken);

        console.log(
          'Number of Candidate IDs for which we are going to do updates::',
          candidateIds.length,
        );

        // Update chat counts first
        let results;
        const dataUpdateService =
          this.dataUpdateService ??
          new CandidateEngagementDataUpdateService(
            this.workspaceQueryService,
            this.staticGraphQLService,
          );

        await dataUpdateService.updateCandidatesWithChatCount(
          candidateIds,
          apiToken,
        );
        // Process chat statuses
        results = await dataUpdateService.processCandidatesChatsGetStatuses(
          apiToken,
          projectIds,
          candidateIds,
          'makeUpdatesonChats',
        );

        await new GoogleSheetsService(
          this.staticGraphQLService,
        ).updateGoogleSheetsWithChatData(results, apiToken);

        // Check stage transitions for each unique candidate only once
        for (const message of jobMessages) {
          const candidateId = message.node.candidate.id;

          // Skip if we've already processed this candidate
          if (processedCandidates.has(candidateId)) {
            continue;
          }

          processedCandidates.add(candidateId);

          const candidate = await this.fetchCandidateById(
            candidateId,
            apiToken,
          );

          if (
            await this.checkForStageTransitions(
              candidate,
              chatFlowOrder,
              apiToken,
            )
          ) {
            eligibleCandidates.add(candidateId);
            eligibleJobs.add(projectId);
          }
        }
      }

      console.log(
        'Number of eligibleCandidates::',
        eligibleCandidates.size,
        'Number of eligibleJobs::',
        eligibleJobs.size,
      );

      return {
        candidateIds: Array.from(eligibleCandidates),
        projectIds: Array.from(eligibleJobs),
      };
    } catch (error) {
      console.error('Error in makeUpdatesonChats:', error);

      return { candidateIds: [], projectIds: [] };
    }
  }

  // Helper methods for grouping candidates by job
  private async groupCandidatesByJob(
    candidateIds: string[],
    apiToken: string,
  ): Promise<Record<string, string[]>> {
    if (candidateIds.length === 0) {
      return {};
    }

    const response = await this.staticGraphQLService.executeGraphQL(
      graphqlToFetchAllCandidateData,
      {
        filter: { id: { in: candidateIds } },
      },
      apiToken,
    );

    const candidates = response?.data?.data?.candidates as
      | {
          edges: CandidateEdge[];
          pageInfo: PageInfo;
        }
      | undefined;

    console.log('Candidates array:', candidates);

    const groupedCandidates = candidates?.edges.reduce(
      (acc: Record<string, string[]>, edge: any) => {
        // Add null checks
        if (!edge?.node) {
          console.log('Invalid edge object:', edge);

          return acc;
        }
        const projectId = edge.node.project?.id;
        const candidateId = edge.node.id;
        if (projectId && candidateId) {
          acc[projectId] = acc[projectId] || [];
          acc[projectId].push(candidateId);
          console.log(`Added candidate ${candidateId} to job ${projectId}`);
        } else {
          console.log('Missing projectId or candidateId:', {
            projectId,
            candidateId,
            edge,
          });
        }

        return acc;
      },
      {},
    );

    console.log('Final grouped candidates:', groupedCandidates);

    return groupedCandidates || {};
  }

  async createChatControl(
    candidateId: string,
    chatControl: ChatControlsObjType,
    apiToken: string,
  ) {
    console.log(
      'Dynamically changing the chat controls to true if conditions are being met.',
    );
    console.log(
      'Setting the:::chatControl.chatControlType:::',
      chatControl.chatControlType,
      'to true for candidate::',
      candidateId,
    );
    const candidate = await this.fetchCandidateById(candidateId, apiToken);

    // A stop is the recruiter's decision, not a stage-transition side effect.
    // Clearing it here let the next cron tick or stage start message someone
    // who had opted out, so the flag is left exactly as it is.
    const graphqlVariables = {
      idToUpdate: candidateId,
      input: buildCandidateFlagsPatchUpdate(candidate, {
        [chatControl.chatControlType]: true,
      }),
    };
    const response = await this.staticGraphQLService.executeGraphQL(
      graphQltoUpdateOneCandidate,
      graphqlVariables,
      apiToken,
    );

    if (response.data.errors) {
      console.log('Error in startChat:', response.data.errors);
    }

    // console.log(
    //   'Response from create ChatControl',
    //   response.data.data?.updateCandidate,
    //   'for chat control',
    //   chatControl.chatControlType,
    //   'for candidate ID:',
    //   candidateId,
    // );

    return response.data;
  }

  async engageCandidates(
    candidates: CandidateNode[],
    candidateJob: Project,
    chatControl: ChatControlsObjType,
    chatFlowConfigObj,
    apiToken: string,
  ) {
    console.log(
      'These are the candidates who we want to engage ::',
      candidates.length,
      'for chat Control:',
      chatControl.chatControlType,
    );

    const sortedCandidates: CandidateNode[] =
      sortCandidatesByLatestChatMessage(candidates);
    const config = chatFlowConfigObj[chatControl.chatControlType];

    if (!config) {
      console.log(
        `No configuration found for chat control type: ${chatControl?.chatControlType}`,
      );
      return;
    }

    const filteredCandidatesToEngage = sortedCandidates.filter((candidate) => {
      const isEligible = candidate
        ? config.isEligibleForEngagement(candidate)
        : false;
      return isEligible;
    });

    console.log(
      'Number of filtered candidates to engage after time scheduling: ',
      filteredCandidatesToEngage?.length,
      'for chatcontrol',
      chatControl.chatControlType,
    );
    console.log(
      'Names of filtered candidates to engage after filtering ',
      filteredCandidatesToEngage?.map((candidate) => candidate.name),
      'for chatcontrol',
      chatControl.chatControlType,
    );

    for (const candidate of filteredCandidatesToEngage) {
      await (
        this.dataUpdateService ??
        new CandidateEngagementDataUpdateService(
          this.workspaceQueryService,
          this.staticGraphQLService,
        )
      ).setCandidateEngagementStatusToFalse(candidate?.id, apiToken);
      await this.processCandidate(
        candidate,
        candidateJob,
        chatControl,
        apiToken,
      );
    }
  }

  async startChatControlEngagement(
    candidates: CandidateNode[],
    candidateJob: Project,
    chatControl: ChatControlsObjType,
    chatFlowConfigObj: Record<chatControlType, ChatFlowConfig>,
    apiToken: string,
  ) {
    console.log(
      'This is the number of candidates in startChatControlEngagement::',
      candidates?.length,
      'for job name::',
      candidateJob?.name,
    );
    const config = chatFlowConfigObj[chatControl.chatControlType];

    if (!config) {
      console.log(
        `No configuration found for chat control type: ${chatControl?.chatControlType}`,
      );
      return;
    }

    await config.preProcessing?.(
      candidates as CandidateNode[],
      candidateJob,
      chatControl,
      apiToken,
      this.workspaceQueryService,
    );

    const filterCandidates = (candidate: CandidateNode) => {
      if (!candidate) return false;
      const chatFlowOrder = (
        candidateJob?.chatFlowOrder ||
        this.chatFlowConfigBuilder.getDefaultChatFlowOrder()
      ).map(normalizeChatControlType);
      const currentIndex = chatFlowOrder.indexOf(chatControl.chatControlType);

      if (currentIndex != 0) {
        if (
          getCandidateLastEngagementChatControl(candidate) !==
          chatControl?.chatControlType
        ) {
          const waitTime =
            TimeManagement?.timeDifferentials
              ?.timeDifferentialInMinutesBeforeStartingNextStageMessaging *
            60 *
            1000;
          const cutoffTime = new Date(Date.now() - waitTime).toISOString();
          if (new Date(candidate?.updatedAt).toISOString() > cutoffTime) {
            console.log(
              `Stage transition waiting period not elapsed for candidate ${candidate?.name}, last engagement was ${getCandidateLastEngagementChatControl(candidate)}, last udpated was ${candidate?.updatedAt} and cutoff time is ${cutoffTime}`,
            );
            return false;
          }
        } else {
          console.log(
            `Candidate ${candidate?.name} is eligible for stage transition from startChat because its the first one`,
          );
        }
      }
      return config.filterLogic(candidate);
    };

    const filteredCandidatesToStartEngagement =
      candidates?.filter(filterCandidates);
    console.log(
      'Number of candidates to start chat engagement::',
      filteredCandidatesToStartEngagement?.length,
      'for chatControl::',
      chatControl?.chatControlType,
      'for job name::',
      candidateJob?.name,
    );
    for (const candidate of filteredCandidatesToStartEngagement) {
      const chatReply: chatControlType = chatControl.chatControlType;
      await this.createAndUpdateCandidateStartChatChatMessage(
        chatReply,
        candidate,
        candidateJob,
        chatControl,
        apiToken,
        chatFlowConfigObj,
      );
    }
  }

  async fetchAllCandidatesWithAllChatControlsByProjectId(
    projectId: string,
    apiToken: string,
  ): Promise<CandidateNode[]> {
    console.log(
      'Fetching all candidates with chatControlType by job ID:',
      projectId,
    );
    const allCandidates: CandidateNode[] = [];
    try {
      const timestampedFilter = {
        projectId: { eq: projectId },
      };
      let hasNextPage = true;
      let lastCursor: string | null = null;
      while (hasNextPage) {
        const response = await this.staticGraphQLService.executeGraphQL(
          // graphqlToFetchAllCandidateDataForTable, { lastCursor, limit: 400, filter: timestampedFilter, orderBy: [{ createdAt: 'DESC' }] },
          graphqlToFetchAllCandidateDataWithFieldValues,
          {
            lastCursor,
            limit: 400,
            filter: timestampedFilter,
            orderBy: [{ createdAt: 'DESC' }],
          },
          apiToken,
        );
        const candidates = response?.data?.data?.candidates as
          | {
              edges: CandidateEdge[];
              pageInfo: PageInfo;
            }
          | undefined;
        if (!candidates) {
          console.log('No candidates found for this filter condition');
          break;
        }
        const edges = candidates.edges || [];
        hasNextPage = candidates.pageInfo?.hasNextPage || false;
        if (!edges.length) {
          hasNextPage = false;
          break;
        }
        allCandidates.push(...edges.map((edge) => edge.node));
        if (!hasNextPage) {
          break;
        }
        lastCursor = candidates.pageInfo?.endCursor;
      }
      console.log(
        `Fetched ${allCandidates.length} candidates for job ID ${projectId}`,
      );
      return allCandidates;
    } catch (error) {
      console.error('Error fetching candidates by job ID:', error);
      throw error;
    }
  }

  async fetchAllCandidatesWithAllChatControls(
    chatControlTypeValue: chatControlType,
    apiToken: string,
  ): Promise<CandidateNode[]> {
    const flagFilters =
      chatControlTypeValue === 'allStartedAndStoppedChats'
        ? [
            { stopChat: { eq: false }, startChat: { eq: true } },
            { stopChat: { eq: true }, startChat: { eq: true } },
          ]
        : [];

    const allCandidates: CandidateNode[] = [];
    try {
      const timestamp = new Date().toISOString();
      let lastCursor: string | null = null;
      let hasNextPage = true;

      while (hasNextPage) {
        const response = await this.staticGraphQLService.executeGraphQL(
          graphqlToFetchAllCandidateData,
          {
            lastCursor,
            limit: 400,
            filter: { updatedAt: { lte: timestamp } },
            orderBy: [{ updatedAt: 'DESC' }],
          },
          apiToken,
        );

        const candidates = response?.data?.data?.candidates as
          | {
              edges: CandidateEdge[];
              pageInfo: PageInfo;
            }
          | undefined;

        if (!candidates?.edges.length) {
          break;
        }

        hasNextPage = candidates?.pageInfo?.hasNextPage || false;
        const newCandidates = candidates.edges
          .map((edge) => edge.node)
          .filter((candidate) => {
            const isNew = !allCandidates.some(
              (existing) => existing.id === candidate.id,
            );
            const isRecent =
              new Date(candidate.updatedAt) <= new Date(timestamp);
            const matchesFlags =
              flagFilters.length === 0 ||
              matchesCandidateFlagFilters(candidate, flagFilters);

            return isNew && isRecent && matchesFlags;
          });
        allCandidates.push(...newCandidates);
        if (!hasNextPage) {
          break;
        }
        lastCursor = candidates?.pageInfo?.endCursor ?? null;
      }

      console.log(
        `Fetched ${allCandidates.length} fresh candidates at ${timestamp} for chatControlType ${chatControlTypeValue}`,
      );
    } catch (error) {
      console.log('Error fetching candidates:', error);
    }

    return allCandidates;
  }

  async fetchAllCandidatesWithSpecificChatControl(
    chatControlTypeValue: chatControlType,
    activeJobsIds: string[],
    chatFlowConfigObj: Record<string, ChatFlowConfig>,
    apiToken: string,
  ): Promise<CandidateNode[]> {
    const config = chatFlowConfigObj[chatControlTypeValue];
    if (!config || !config.chatFilters) {
      console.log(
        `No configuration or filters found for chat control type: ${chatControlTypeValue}`,
      );
      return [];
    }

    if (!activeJobsIds || activeJobsIds.length === 0) {
      console.log('No active jobs found, returning empty candidates array');
      return [];
    }
    console.log('activeJobsIds::', activeJobsIds);
    const flagFilters = config.chatFilters();
    const allCandidates: CandidateNode[] = [];
    try {
      const workspaceId =
        await this.workspaceQueryService.getWorkspaceIdFromToken(apiToken);
      const timestamp = new Date().toISOString();
      let lastCursor: string | null = null;
      let hasNextPage = true;

      while (hasNextPage) {
        const response = await this.staticGraphQLService.executeGraphQL(
          graphqlToFetchAllCandidateData,
          {
            lastCursor,
            limit: 400,
            filter: {
              projectId: { in: activeJobsIds },
              updatedAt: { lte: timestamp },
            },
            orderBy: [{ updatedAt: 'DESC' }],
          },
          apiToken,
        );
        const candidates = response?.data?.data?.candidates as
          | {
              edges: CandidateEdge[];
              pageInfo: PageInfo;
            }
          | undefined;

        if (response.data.errors) {
          console.log(
            'Errors in executeGraphQL:',
            response.data.errors,
            'with workspace Id:',
            workspaceId,
          );
          break;
        }
        const edges = candidates?.edges || [];
        hasNextPage = candidates?.pageInfo?.hasNextPage || false;
        if (!edges.length) {
          break;
        }
        console.log(
          'All candidates::',
          allCandidates?.length,
          'for workspaceId::',
          workspaceId,
        );
        const newCandidates = edges
          .map((edge) => edge.node)
          .filter((candidate) => {
            const isNew = !allCandidates.some(
              (existing) => existing.id === candidate.id,
            );
            const isRecent =
              new Date(candidate.updatedAt) <= new Date(timestamp);
            const matchesEngagementWindow =
              (isCandidateFlagTrue(candidate, 'engagementStatus') &&
                isCandidateFlagTrue(candidate, 'startChat') &&
                !isCandidateFlagTrue(candidate, 'stopChat') &&
                (!isCandidateFlagTrue(candidate, 'startChatCompleted') ||
                  candidate.candidateFlags?.startChatCompleted === false)) ||
              (!isCandidateFlagTrue(candidate, 'engagementStatus') &&
                isCandidateFlagTrue(candidate, 'startChat') &&
                !isCandidateFlagTrue(candidate, 'stopChat') &&
                new Date(candidate.updatedAt).toISOString() >=
                  new Date(
                    new Date(timestamp).getTime() - 15 * 60 * 1000,
                  ).toISOString());
            const matchesChatControl = matchesCandidateFlagFilters(
              candidate,
              flagFilters,
            );

            return (
              isNew && isRecent && matchesEngagementWindow && matchesChatControl
            );
          });
        allCandidates.push(...newCandidates);
        console.log(
          'newCandidates::',
          newCandidates.length,
          'for workspaceId::',
          workspaceId,
        );
        console.log(
          'Candidate names fetched::',
          allCandidates?.map((candidate) => candidate.name),
        );
        if (!hasNextPage) {
          break;
        }
        lastCursor = candidates?.pageInfo?.endCursor || null;
      }
      console.log(
        `Fetched ${allCandidates.length} fresh candidates at ${timestamp} for chatControlType ${chatControlTypeValue}`,
      );
    } catch (error) {
      console.error('Error fetching candidates:', error);
      console.error('Stack trace:', error.stack);
    }
    console.log(
      'Number of candidates fetched in fetchAllCandidatesWithSpecificChatControl::',
      allCandidates.length,
    );
    return allCandidates;
  }

  async updateCandidatesChatControls(apiToken: string) {
    const { candidateIds, projectIds } =
      await this.makeUpdatesonChats(apiToken);
    const candidatesByJob = await this.groupCandidatesByJob(
      candidateIds,
      apiToken,
    );

    for (const [projectId, jobCandidates] of Object.entries(candidatesByJob)) {
      const job = await new FilterCandidates(
        this.workspaceQueryService,
        this.staticGraphQLService,
      ).fetchJobById(projectId, apiToken);
      const chatFlowOrder =
        job?.chatFlowOrder ||
        this.chatFlowConfigBuilder.getDefaultChatFlowOrder();

      for (const candidateId of jobCandidates) {
        const candidate = await this.fetchCandidateById(candidateId, apiToken);
        for (let i = 0; i < chatFlowOrder.length - 1; i++) {
          const currentStage = chatFlowOrder[i];
          const nextStage = chatFlowOrder[i + 1];
          const isCurrentStageCompleted = isChatControlCompleted(
            candidate,
            currentStage,
          );
          const hasNextStageStarted = getCandidateChatControlValue(
            candidate,
            nextStage,
          );

          if (isCurrentStageCompleted && !hasNextStageStarted) {
            await this.createChatControl(
              candidateId,
              { chatControlType: normalizeChatControlType(nextStage) },
              apiToken,
            );
            console.log(
              `Transitioned candidate ${candidateId} from ${currentStage} to ${nextStage}`,
            );
            break;
          }
        }
      }
    }
  }

  async fetchSpecificPeopleToEngageBasedOnChatControl(
    chatControl: ChatControlsObjType,
    chatFlowConfigObj: Record<chatControlType, ChatFlowConfig>,
    apiToken: string,
  ): Promise<{
    candidates: CandidateNode[];
    candidateJobs: Map<string, Project>;
  }> {
    try {
      const workspaceId =
        await this.workspaceQueryService.getWorkspaceIdFromToken(apiToken);
      const workspaceKeys =
        await this.workspaceQueryService.getWorkspaceKeys(workspaceId);
      const isOrgChartEnabled = resolveIsOrgChartEnabledFromWorkspace(
        workspaceKeys?.is_org_chart_enabled,
      );
      const query = getGraphqlToFindManyProjects(isOrgChartEnabled);

      const response = await this.staticGraphQLService.executeGraphQL(
        query,
        { filter: { isActive: { eq: true } } },
        apiToken,
      );
      const activeJobs = response?.data?.data?.projects as
        | {
            edges: ProjectEdge[];
            pageInfo: PageInfo;
          }
        | undefined;
      const activeJobsEdges = activeJobs?.edges || [];
      const activeJobsIds = activeJobsEdges.map((edge) => edge.node.id);
      console.log(
        'activeJobs to consider::',
        activeJobsEdges.map((edge) => edge.node.name),
      );

      const candidates = await this.fetchAllCandidatesWithSpecificChatControl(
        chatControl.chatControlType,
        activeJobsIds,
        chatFlowConfigObj,
        apiToken,
      );

      const candidateJobs = new Map<string, Project>();
      candidates.forEach((candidate) => {
        if (candidate?.project?.id) {
          candidateJobs.set(candidate.project.id, candidate.project);
        }
      });

      // const candidatePeopleIds = candidates
      //   ?.filter((c) => c?.people?.id)
      //   .map((c) => c?.people?.id);
      // const people = await new FilterCandidates(
      //   this.workspaceQueryService,
      //   this.staticGraphQLService,
      // ).fetchAllPeopleByPeopleIds(candidatePeopleIds, apiToken);
      console.log('Number of all people fetched ::', candidates.length);
      return { candidates, candidateJobs };
    } catch (error) {
      console.log(
        'Error in fetchSpecificPeopleTo EngageBasedOnChatControl:',
        error,
      );
      throw error;
    }
  }

  async executeCandidateEngagement(apiToken: string) {
    try {
      console.log(
        'Cron running and cycle started to check candidate engagement',
      );
      console.log(`Execution started at: ${new Date().toISOString()}`);

      const defaultChatFlowOrder =
        this.chatFlowConfigBuilder.getDefaultChatFlowOrder();
      let chatFlowConfigObj =
        this.chatFlowConfigBuilder.buildChatFlowConfig(defaultChatFlowOrder);

      const chatFlow = Object.entries(chatFlowConfigObj)
        .filter(([, config]) => config.order > 0)
        .sort(([, a], [, b]) => a.order - b.order)
        .map(([, config]) => ({ chatControlType: config.type }));

      for (const chatControl of chatFlow) {
        console.log('chatControl::', chatControl);
        const executionTime = new Date().toISOString();

        console.log(
          `Starting ${chatControl.chatControlType} execution at ${executionTime}`,
        );

        const { candidates, candidateJobs } =
          await this.fetchSpecificPeopleToEngageBasedOnChatControl(
            chatControl,
            chatFlowConfigObj as Record<chatControlType, ChatFlowConfig>,
            apiToken,
          );
        // console.log("Candidates fetched::", candidates?.map((candidate) => candidate.name));
        console.log(
          'Number of candidates fetched::',
          candidates?.length,
          'for chatControlType::',
          chatControl.chatControlType,
        );
        for (const [projectId, job] of candidateJobs) {
          if (job?.chatFlowOrder) {
            // A project not yet folded still lists the retired video stage;
            // building a config for it would create a stage the lane cannot run
            chatFlowConfigObj = this.chatFlowConfigBuilder.buildChatFlowConfig(
              job.chatFlowOrder.map(normalizeChatControlType),
            );
          }
          console.log('Number of candidates fetched::', candidates?.length);
          const candidatesForJob = candidates.filter((candidate) => {
            return candidate?.project?.id === projectId;
          });

          console.log(
            'Number of candidates for job::',
            candidatesForJob?.length,
          );
          if (candidatesForJob.length > 0) {
            await this.startChatControlEngagement(
              candidatesForJob as CandidateNode[],
              job,
              chatControl,
              chatFlowConfigObj as Record<chatControlType, ChatFlowConfig>,
              apiToken,
            );
            await this.engageCandidates(
              candidatesForJob as CandidateNode[],
              job,
              chatControl,
              chatFlowConfigObj,
              apiToken,
            );
          }
        }
        console.log(
          `Completed ${chatControl.chatControlType} execution at ${new Date().toISOString()}`,
        );
      }
    } catch (error) {
      console.log('Error in check Candidate Engagement', error);
    }
  }

  async fetchLinkedinSockMessages(token: string) {
    console.log('These are the fetch linkedin sock messages');
    let data = JSON.stringify({});
    const arxenaSiteBaseUrl =
      process.env.ARXENA_SITE_BASE_URL || 'http://localhost:5050';

    console.log('arxenaSiteBaseUrl::', arxenaSiteBaseUrl);

    let config = {
      method: 'post',
      maxBodyLength: Infinity,
      url: arxenaSiteBaseUrl + '/get_linkedin_unread_messages',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      data: data,
    };

    try {
      const response = await axios.request(config);
      return response.data;
    } catch (error) {
      console.error('Error fetching LinkedIn messages:', error);
      throw error;
    }
  }
}
