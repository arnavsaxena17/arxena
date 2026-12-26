import {
  buildCandidateFlagsPatchUpdate,
  CandidateEdge,
  CandidateNode,
  ChatControlsObjType,
  ChatHistoryItem,
  graphqlToFetchAllCandidateData,
  graphqlToFetchAllCandidateDataWithFieldValues,
  graphQltoUpdateOneCandidate,
  matchesCandidateFlagFilter,
  Project,
  MessageNode,
  PageInfo,
} from 'twenty-shared';

import {
  MEETING_SCHEDULING_STAGE,
  START_CHAT_STAGE,
} from 'src/engine/core-modules/workspace-modifications/object-apis/data/prompts';
import { OpenAIArxMultiStepClient } from 'src/engine/core-modules/arx-chat/services/llm-agents/arx-multi-step-client';
import { PromptingAgents } from 'src/engine/core-modules/arx-chat/services/llm-agents/prompting-agents';
import { WorkspaceMemberUnipileService } from 'src/engine/core-modules/arx-chat/services/workspace-member-unipile.service';
import { WorkspaceQueryService } from 'src/engine/core-modules/workspace-modifications/workspace-modifications.service';

import { Injectable, Optional } from '@nestjs/common';
import { CalendarEmailService } from 'src/engine/core-modules/arx-chat/utils/calendar-email';
import { type CandidateChatSendOutcome } from 'src/engine/core-modules/arx-chat/utils/candidate-chat-send-outcome.util';
import {} from 'src/engine/core-modules/arx-chat/utils/messaging-channel.util';
import { StaticGraphQLService } from 'src/engine/core-modules/graphql/static-graphql.service';
import { CandidateEngagementDataUpdateService } from './candidate-engagement-data-update.service';
import { FilterCandidates } from './filter-candidates';

@Injectable()
export class CandidateEngagementArx {
  constructor(
    private readonly workspaceQueryService: WorkspaceQueryService,
    private readonly staticGraphQLService: StaticGraphQLService,
    @Optional()
    private readonly dataUpdateService?: CandidateEngagementDataUpdateService,
    @Optional()
    private readonly workspaceMemberUnipileService?: WorkspaceMemberUnipileService,
    @Optional()
    private readonly calendarEmailService?: CalendarEmailService,
  ) {}

  // Static factory method for backward compatibility
  static create(
    workspaceQueryService: WorkspaceQueryService,
    staticGraphQLService: StaticGraphQLService,
    workspaceMemberUnipileService?: WorkspaceMemberUnipileService,
    calendarEmailService?: CalendarEmailService,
  ): CandidateEngagementArx {
    const instance = new CandidateEngagementArx(
      workspaceQueryService,
      staticGraphQLService,
      undefined,
      workspaceMemberUnipileService,
      calendarEmailService,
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
      ).buildChatHistory(messagesList, candidateId);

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

    // A stop is the recruiter's decision, not a side effect of a stage
    // start. Clearing it here let the next stage start message someone who had
    // opted out, so the flag is left exactly as it is.
    const graphqlVariables = {
      idToUpdate: candidateId,
      input: buildCandidateFlagsPatchUpdate(candidate, {
        [chatControl.chatControlType]: true,
        // Tells the change listener this start already has its job
        stageStartedAt: new Date().toISOString(),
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
}
