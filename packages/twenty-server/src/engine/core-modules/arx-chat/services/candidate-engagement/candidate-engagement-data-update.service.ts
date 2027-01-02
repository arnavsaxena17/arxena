import { Injectable } from '@nestjs/common';
import { WorkspaceMemberArxService } from 'src/engine/core-modules/arx-chat/services/workspace-member-arx.service';
import { BillingExceptionCode } from 'src/engine/core-modules/billing/billing.exception';
import { StaticGraphQLService } from 'src/engine/core-modules/graphql/static-graphql.service';
import { materializeCandidateTouchWithGraphQL } from 'src/engine/core-modules/outreach-command/services/outreach-command-materialize.service';
import { getCandidateLane } from 'src/engine/core-modules/recruiter-agent/utils/candidate-lane-registry.util';
import { WorkspaceQueryService } from 'src/engine/core-modules/workspace-modifications/workspace-modifications.service';
import { InsufficientCreditsEmail, renderEmail } from 'twenty-emails';
import {
  buildCandidateFlagsPatchUpdate,
  CandidateNode,
  CandidatesEdge,
  graphqlQueryToCreateOneNewChatMessage,
  graphqlToFetchAllCandidateData,
  graphQltoUpdateOneCandidate,
  PageInfo,
  whatappUpdateMessageObjType,
  workspaceMemberDisplayName,
  workspaceMemberEmail,
} from 'twenty-shared';
import { type CandidateFlags } from 'twenty-shared/arx';
import { v4 as uuidv4 } from 'uuid';
import { FilterCandidates } from './filter-candidates';

// Chat-message and engagement-status writes shared by UpdateChat and
// EngagedCandidateQueueService. It lives in its own service because both need
// the same chain: UpdateChat calls it while sending, the queue service calls it
// while processing. Injecting one into the other would make them a cycle.
// The provider reports an exhausted balance either on the error or in its body.
// A workspace out of credits is stopped by billing before the call is made.
const isInsufficientQuotaError = (error: unknown): boolean => {
  const openAiError = error as
    | { code?: string; error?: { type?: string } }
    | null
    | undefined;

  return (
    openAiError?.error?.type === 'insufficient_quota' ||
    openAiError?.code === 'insufficient_quota' ||
    openAiError?.code === BillingExceptionCode.BILLING_CREDITS_EXHAUSTED
  );
};

@Injectable()
export class CandidateEngagementDataUpdateService {
  constructor(
    protected readonly workspaceQueryService: WorkspaceQueryService,
    protected readonly staticGraphQLService: StaticGraphQLService,
  ) {}

  async updateCandidatesWithChatCount(
    candidateIds: string[],
    apiToken: string,
  ) {
    try {
      console.log('Updating candidates with chat count');
      console.log('Candidate ids for updating chat count::', candidateIds);
      const graphqlQueryObj = JSON.stringify({
        query: graphqlToFetchAllCandidateData,
        variables: { filter: { id: { in: candidateIds } } },
      });
      const response = await this.staticGraphQLService.executeGraphQL(
        graphqlToFetchAllCandidateData,
        { filter: { id: { in: candidateIds } } },
        apiToken,
      );
      const candidates = response?.data?.data?.candidates as
        | {
            edges: CandidatesEdge[];
            pageInfo: PageInfo;
          }
        | undefined;
      const currentCandidates = candidates?.edges || [];

      console.log('Number of current Candidates:', currentCandidates.length);
      for (const candidate of currentCandidates) {
        const currentCount = candidate.node.chatCount || 0;

        console.log('Current chat count::', currentCount);
        const messagesList = await new FilterCandidates(
          this.workspaceQueryService,
          this.staticGraphQLService,
        ).fetchAllChatMessages(candidate.node.id, apiToken);
        const newCount = messagesList.length;

        console.log('New chat count::', newCount);
        if (newCount !== currentCount) {
          const graphqlVariables = {
            idToUpdate: candidate.node.id,
            input: { chatCount: newCount },
          };
          const updateGraphqlQueryObj = JSON.stringify({
            query: graphQltoUpdateOneCandidate,
            variables: graphqlVariables,
          });
          const updateResponse = await this.staticGraphQLService.executeGraphQL(
            graphQltoUpdateOneCandidate,
            graphqlVariables,
            apiToken,
          );

          if (updateResponse.data.errors) {
            console.log(
              'Error updating chat count:',
              updateResponse.data.errors,
            );
          } else {
            console.log(
              `Updated chat count for candidate ${candidate.node.id} from ${currentCount} to ${newCount}`,
            );
          }
        } else {
          console.log(
            `Chat count for candidate ${candidate.node.id} is already up to date`,
          );
        }
      }
    } catch (error) {
      console.error('Error in updateCandidates WithChatCount:', error);
    }
  }

  private async sendInsufficientCreditsEmail(
    apiToken: string,
    recruiterId: string,
  ) {
    try {
      const workspaceName =
        await this.workspaceQueryService.getWorkspaceNameFromToken(apiToken);
      const currentUser = await new WorkspaceMemberArxService(
        this.staticGraphQLService,
      ).getById(recruiterId, apiToken);

      // Send socket notification to the recruiter
      if (recruiterId) {
        this.workspaceQueryService.webSocketService.sendToUser(
          recruiterId,
          'openai_credits_status',
          {
            hasInsufficientCredits: true,
          },
        );
      }

      const emailTemplate = InsufficientCreditsEmail({
        userName: workspaceMemberDisplayName(currentUser) || '',
        workspaceDisplayName: workspaceName || 'Arxena',
        locale: 'en',
      });

      const html = await renderEmail(emailTemplate);
      const text = await renderEmail(emailTemplate, {
        plainText: true,
      });

      await this.workspaceQueryService.emailService.send({
        from: `Arxena <${process.env.EMAIL_FROM_ADDRESS || 'no-reply@arxena.com'}>`,
        to: workspaceMemberEmail(currentUser) ?? undefined,
        subject: 'OpenAI Credits Depleted - Action Required ⚠️',
        html,
        text,
      });

      console.log(
        'Sent insufficient credits email to:',
        workspaceMemberEmail(currentUser),
      );
    } catch (error) {
      console.error('Error sending insufficient credits email:', error);
    }
  }

  // An exhausted balance stops every candidate chat, so the recruiter hears of
  // it by email
  async notifyIfCreditsDepleted(
    error: unknown,
    apiToken: string,
    recruiterId: string | null | undefined,
  ): Promise<void> {
    if (recruiterId && isInsufficientQuotaError(error)) {
      await this.sendInsufficientCreditsEmail(apiToken, recruiterId);
    }
  }

  // Only the first message changes the status in code; everything after it is
  // the candidate chat's call
  private async recordFirstMessage(
    candidate: CandidateNode,
    apiToken: string,
  ): Promise<void> {
    const status = candidate?.candConversationStatus;

    // undefined: this candidate was loaded without its status
    if (status !== null && status !== 'NOT_CONTACTED') {
      return;
    }

    try {
      const workspaceId =
        await this.workspaceQueryService.getWorkspaceIdFromToken(apiToken);

      if (workspaceId) {
        await getCandidateLane()?.recordFirstMessage({
          workspaceId,
          candidateId: candidate.id,
        });
      }
    } catch (error) {
      console.log('Could not record the first message:', error);
    }
  }

  async createAndUpdateChatMessage(
    candidate: CandidateNode,
    whatappUpdateMessageObj: whatappUpdateMessageObjType,
    apiToken: string,
    options?: { createdAt?: string },
  ) {
    console.log(
      'This is the message being updated in the database ',
      whatappUpdateMessageObj?.messages[0]?.content || '',
    );
    const createNewChatMessageUpdateVariables = {
      input: {
        position: 'first',
        id: whatappUpdateMessageObj?.id || uuidv4(),
        candidateId: candidate?.id,
        personId: candidate?.peopleId,
        message:
          whatappUpdateMessageObj?.messages[0]?.content ||
          whatappUpdateMessageObj?.messages[0]?.text ||
          '',
        phoneFrom: whatappUpdateMessageObj?.phoneNumberFrom,
        phoneTo: whatappUpdateMessageObj?.phoneNumberTo,
        projectId: candidate?.project?.id,
        recruiterId: candidate?.project?.recruiterId,
        name: whatappUpdateMessageObj?.messageType,
        lastEngagementChatControl:
          whatappUpdateMessageObj?.lastEngagementChatControl,
        // The stage prompt is rebuilt every turn, so it is never stored
        messageObj: whatappUpdateMessageObj?.messageObj?.filter(
          ({ role }) => role !== 'system',
        ),
        whatsappDeliveryStatus: whatappUpdateMessageObj.whatsappDeliveryStatus,
        externalMessageId: whatappUpdateMessageObj?.externalMessageId,
        typeOfMessage: whatappUpdateMessageObj?.typeOfMessage,
        audioFilePath: whatappUpdateMessageObj?.databaseFilePath,
        ...(options?.createdAt ? { createdAt: options.createdAt } : {}),
      },
    };

    try {
      console.log(
        'GRAPHQL WITH WHATSAPP MESSAGE:',
        createNewChatMessageUpdateVariables?.input?.message,
      );
      const response = (await this.staticGraphQLService.executeGraphQL(
        graphqlQueryToCreateOneNewChatMessage,
        createNewChatMessageUpdateVariables,
        apiToken,
      )) as {
        data?: {
          errors?: Array<{ message?: string }>;
          data?: unknown;
        };
      };

      const graphQLErrors = response?.data?.errors;
      if (graphQLErrors && graphQLErrors.length > 0) {
        console.error(
          'createChatMessage failed:',
          graphQLErrors.map((error) => error.message).join('; '),
        );

        return undefined;
      }

      if (whatappUpdateMessageObj?.messageType === 'botMessage') {
        await this.recordFirstMessage(candidate, apiToken);
      }

      const recruiterId = candidate?.project?.recruiterId;
      // console.log('This is the recruiterId::', recruiterId);
      if (recruiterId) {
        // console.log(
        //   'Sending WebSocket event to the specific recruiter::',
        //   recruiterId,
        // );
        this.workspaceQueryService.webSocketService.sendToUser(
          recruiterId,
          'chat_message_updated',
          {
            candidateId: candidate?.id,
            projectId: candidate?.project?.id,
            messageId: createNewChatMessageUpdateVariables.input.id,
          },
        );
        // console.log(
        //   'WebSocket event sent to the specific recruiter::',
        //   recruiterId,
        // );
      } else {
        console.log(
          'No recruiterId found for the message, skipping WebSocket notification',
        );
      }

      return response.data;
    } catch (error) {
      console.log(error);
    }
  }

  // The candidate was loaded when the turn began. Writing those flags back
  // would undo what the turn's tools saved since: reminders, answers, a stop.
  private async readCurrentFlags(
    candidate: CandidateNode,
    apiToken: string,
  ): Promise<{ candidateFlags: CandidateFlags | null }> {
    const workspaceId =
      await this.workspaceQueryService.getWorkspaceIdFromToken(apiToken);
    const rows = await this.workspaceQueryService.executeWorkspaceRawQuery<
      { candidateFlags: CandidateFlags | null }[]
    >(
      `SELECT "candidateFlags" FROM "${this.workspaceQueryService.getDataSourceSchema(workspaceId)}"."_candidate" WHERE id = $1`,
      [candidate.id],
      workspaceId,
    );

    if (!rows[0]) {
      throw new Error(`Candidate ${candidate.id} not found`);
    }

    return rows[0];
  }

  async updateCandidateEngagementStatus(
    candidate: CandidateNode,
    whatappUpdateMessageObj: whatappUpdateMessageObjType,
    apiToken: string,
    options?: {
      messagingChannelOverride?: string | null;
      skipOutreachMaterialize?: boolean;
    },
  ) {
    const candidateEngagementStatus =
      whatappUpdateMessageObj.messageType !== 'botMessage';

    console.log(
      'Updating candidate engagement status to:',
      candidateEngagementStatus,
      'for candidate id::',
      candidate?.id,
    );
    try {
      const updateCandidateObjectVariables = {
        idToUpdate: candidate?.id,
        input: buildCandidateFlagsPatchUpdate(
          await this.readCurrentFlags(candidate, apiToken),
          {
            engagementStatus: candidateEngagementStatus,
            lastEngagementChatControl:
              whatappUpdateMessageObj.lastEngagementChatControl,
          },
        ),
      };
      const response = await this.staticGraphQLService.executeGraphQL(
        graphQltoUpdateOneCandidate,
        updateCandidateObjectVariables,
        apiToken,
      );

      // An instruction to our own chat is not a touch in either direction
      if (
        !options?.skipOutreachMaterialize &&
        whatappUpdateMessageObj.messageType !== 'agentInstruction'
      ) {
        const touch =
          whatappUpdateMessageObj.messageType === 'botMessage'
            ? 'outbound'
            : 'inbound';

        await materializeCandidateTouchWithGraphQL({
          staticGraphQLService: this.staticGraphQLService,
          candidateId: candidate?.id,
          touch,
          apiToken,
          companyId:
            (
              candidate as {
                project?: { companyId?: string; company?: { id?: string } };
              }
            )?.project?.companyId ??
            (candidate as { project?: { company?: { id?: string } } })?.project
              ?.company?.id,
          messagingChannel:
            options?.messagingChannelOverride ??
            (candidate as { messagingChannel?: string })?.messagingChannel,
        });
      }

      return response.data;
    } catch (error) {
      console.log('Error in updating candidate status::', error);
    }
  }

  async updateCandidateEngagementDataInTable(
    candidate: CandidateNode,
    whatappUpdateMessageObj: whatappUpdateMessageObjType,
    apiToken: string,
    isAfterMessageSent = false,
  ) {
    if (candidate?.name === '') return;
    console.log('Candidate information retrieved successfully');
    const chatMessage = await this.createAndUpdateChatMessage(
      candidate,
      whatappUpdateMessageObj,
      apiToken,
    );

    if (!chatMessage || isAfterMessageSent) {
      console.log(
        'WhatsApp message not found or message already sent, hence not updating the candidate engagement status to true',
      );
      return;
    }
    const updateCandidateStatusObj = await this.updateCandidateEngagementStatus(
      candidate,
      whatappUpdateMessageObj,
      apiToken,
    );

    if (!updateCandidateStatusObj) return;

    await this.updateCandidatesWithChatCount([candidate?.id], apiToken);
    return {
      status: 'success',
      message: 'Candidate engagement status updated successfully',
    };
  }
}
