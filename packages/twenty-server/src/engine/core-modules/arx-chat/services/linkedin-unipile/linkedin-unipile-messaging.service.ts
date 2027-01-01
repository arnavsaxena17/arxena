import { isLinkedinSendSimulated } from 'src/engine/core-modules/arx-chat/utils/chat-simulation.util';
import axios from 'axios';
import FormData from 'form-data';
import {
  CandidateNode,
  ChatControlsObjType,
  ChatHistoryItem,
  MessagingChannel,
  Project,
  whatappUpdateMessageObjType,
  workspaceMemberDisplayName,
} from 'twenty-shared';

import { withAcquiredAccountRateLimit } from 'src/engine/core-modules/account-rate-limit/acquire-account-rate-limit.util';
import { FilterCandidates } from 'src/engine/core-modules/arx-chat/services/candidate-engagement/filter-candidates';
import { UpdateChat } from 'src/engine/core-modules/arx-chat/services/candidate-engagement/update-chat';
import { type UnipileChatAttachment } from 'src/engine/core-modules/arx-chat/services/linkedin-unipile/types/unipile-chat-attachment.type';
import {
  appendUnipileChatAttachments,
  appendUnipileVoiceMessage,
} from 'src/engine/core-modules/arx-chat/services/linkedin-unipile/utils/append-unipile-chat-attachments.util';
import { WorkspaceMemberArxService } from 'src/engine/core-modules/arx-chat/services/workspace-member-arx.service';
import { WorkspaceMemberUnipileService } from 'src/engine/core-modules/arx-chat/services/workspace-member-unipile.service';
import { StaticGraphQLService } from 'src/engine/core-modules/graphql/static-graphql.service';
import { materializeCandidateEventWithGraphQL } from 'src/engine/core-modules/outreach-command/services/outreach-command-materialize.service';
import { isValidLinkedInProviderId } from 'src/engine/core-modules/outreach-command/utils/extract-linkedin-attendee-id.util';
import { WorkspaceQueryService } from 'src/engine/core-modules/workspace-modifications/workspace-modifications.service';

// Every lookup counts against the account's daily profile limit, and a chat used
// to make one per message.
// shortcut: kept per process and never evicted, store it on the person if chats grow
const providerIdByPublicIdentifier = new Map<string, string>();

/**
 * Truncates LinkedIn invitation message to under 300 characters
 * Creates a simplified version that maintains the core message
 */

export class LinkedinUnipileMessagingService {
  private baseUrl: string;
  private accessToken: string;

  constructor(
    private readonly workspaceQueryService: WorkspaceQueryService,
    private readonly staticGraphQLService: StaticGraphQLService,
    baseUrl?: string,
    accessToken?: string,
    private readonly workspaceMemberUnipileService?: WorkspaceMemberUnipileService,
  ) {
    this.baseUrl = baseUrl || process.env.UNIPILE_API_URL || '';
    this.accessToken = accessToken || process.env.UNIPILE_ACCESS_TOKEN || '';
  }

  /** Project.recruiterId is the workspace member id of the job's recruiter (see WorkspaceMemberArxService). */
  private jobRecruiterAsWorkspaceMemberId(
    candidateJob: Project | undefined | null,
  ): string | null {
    const id = candidateJob?.recruiterId?.trim();
    return id || null;
  }

  private async readCandidatePinnedMemberId(
    candidateId: string,
    apiToken: string,
  ): Promise<string | null> {
    try {
      const result = (await this.staticGraphQLService.executeGraphQL(
        `query FindCandidatePin($filter: CandidateFilterInput!) {
          candidates(filter: $filter, first: 1) {
            edges {
              node {
                outreachWorkspaceMemberId
              }
            }
          }
        }`,
        { filter: { id: { eq: candidateId } } },
        apiToken,
      )) as {
        candidates?: {
          edges?: Array<{ node?: { outreachWorkspaceMemberId?: string | null } }>;
        };
      };
      const pinned =
        result?.candidates?.edges?.[0]?.node?.outreachWorkspaceMemberId?.trim();

      return pinned || null;
    } catch {
      // Workspaces without the pin field fall back to the project recruiter.
      return null;
    }
  }

  /**
   * LinkedIn Unipile account for outbound sends: job recruiter's linked account first,
   * then workspace-level linkedin_unipile_account_id (legacy single-account workspaces).
   */
  private async resolveLinkedinUnipileAccountId(
    candidateJob: Project,
    apiToken: string,
    candidateId?: string,
  ): Promise<string | null> {
    const workspaceId =
      await this.workspaceQueryService.getWorkspaceIdFromToken(apiToken);
    // A pinned candidate keeps its thread on the member who owns it; only
    // candidates that were pinned (selector or explicit assign) take this path.
    const pinnedMemberId = candidateId
      ? await this.readCandidatePinnedMemberId(candidateId, apiToken)
      : null;
    const jobRecruiterId =
      pinnedMemberId ?? this.jobRecruiterAsWorkspaceMemberId(candidateJob);
    if (this.workspaceMemberUnipileService && jobRecruiterId) {
      const fromProfile =
        await this.workspaceMemberUnipileService.getWorkspaceMemberUnipileAccountId(
          jobRecruiterId,
          workspaceId,
          apiToken,
          'linkedin',
        );
      if (fromProfile?.trim()) {
        return fromProfile.trim();
      }
    }
    const fromWorkspace = await this.workspaceQueryService.getWorkspaceApiKey(
      workspaceId,
      'linkedin_unipile_account_id',
    );
    return fromWorkspace?.trim() || null;
  }


  async truncateLinkedInInvitationMessage(message: string, whatappUpdateMessageObj: whatappUpdateMessageObjType, candidateJob: Project, apiToken: string): Promise<string> {
    const maxLength = 300;

    if (message.length <= maxLength) {
      return message;
    }


    const workspaceMemberArxService = new WorkspaceMemberArxService(
      this.staticGraphQLService,
    );
    const workspaceMember = await workspaceMemberArxService.getByProject(
      candidateJob,
      apiToken,
    );
    if (!workspaceMember) {
      return message.slice(0, maxLength);
    }

    const workspaceCompany =
      await workspaceMemberArxService.getWorkspaceCompanyProfile(apiToken);
    const companyName = workspaceCompany.companyName ?? '';

    // Check if it contains "Global Recruitment" pattern - create a standardized short message
    if (message.includes('Global Recruitment') || message.includes('recruitment firm')) {
      return `Hi, I'm ${workspaceMemberDisplayName(workspaceMember)} from ${companyName}. We have a role that might interest you. Can we connect?`;
    }


    // For other messages, try to preserve the key elements
    // Extract candidate name if present
    const nameMatch = message.match(/Hey (\w+),/);
    const candidateName = nameMatch ? nameMatch[1] : 'there';

    // Create a simplified message
    const simplifiedMessage = `Hi ${candidateName}, I'm ${workspaceMemberDisplayName(workspaceMember)} from ${companyName}. We have a role that might interest you. Can we connect?`;

    // If still too long, use the most basic version
    if (simplifiedMessage.length > maxLength) {
      return `Hi, I'm ${workspaceMemberDisplayName(workspaceMember)} from ${companyName}. We have a role that might interest you. Can we connect?`;
    }

    return simplifiedMessage;
  }

  private async makeRequest<T>(
    endpoint: string,
    method: 'GET' | 'POST' | 'PUT' | 'DELETE' = 'GET',
    data?: any,
    isFormData: boolean = false,
  ): Promise<T> {
    const url = `${this.baseUrl}${endpoint}`;

    const headers: Record<string, string> = {
      'Accept': 'application/json',
      'X-API-KEY': this.accessToken,
    };

    if (isFormData && data && typeof data.getHeaders === 'function') {
      Object.assign(headers, data.getHeaders());
      headers['Accept'] = 'application/json';
      headers['X-API-KEY'] = this.accessToken;
    } else if (!isFormData) {
      headers['Content-Type'] = 'application/json';
    }

    const config: any = {
      method,
      url,
      headers,
    };

    if (data) {
      if (isFormData) {
        config.data = data;
      } else {
        config.data = JSON.stringify(data);
      }
    }

    try {
      console.log('LinkedIn Unipile API request:', { url, method, headers: Object.keys(headers) });
      const response = await axios(config);
      return response.data;
    } catch (error: any) {
      console.error('LinkedIn Unipile API request failed:', error.response?.data || error.message);
      throw error;
    }
  }

  /**
   * Send a LinkedIn message
   */
  async sendMessage(
    accountId: string,
    attendeesIds: string[],
    message: string,
    attachments?: UnipileChatAttachment[],
    voiceMessage?: any,
    videoMessage?: any,
    subject?: string,
    isInMail?: boolean,
    linkedinApi: 'classic' | 'sales_navigator' | 'recruiter' = 'classic',
  ): Promise<any> {
    // Convert all attendee IDs to proper provider_ids if needed
    const convertedAttendeesIds: string[] = [];

    if (attendeesIds.some((attendeeId) => isLinkedinSendSimulated(attendeeId))) {
      throw new Error('CHAT_SIMULATION is on and this LinkedIn profile is not allowed');
    }

    for (let i = 0; i < attendeesIds.length; i++) {
      const attendeeId = attendeesIds[i];
      const convertedId = await this.getProviderId(accountId, attendeeId);
      convertedAttendeesIds.push(convertedId);

      // Wait 1 second before the next request (except for the last one)
      if (i < attendeesIds.length - 1) {
        await new Promise(resolve => setTimeout(resolve, 1000));
      }
    }
    console.log("This is the converted attendees ids to which we are sending the message!!!", convertedAttendeesIds);
    console.log("This is the converted attendees ids length!!!", convertedAttendeesIds.length);

    const formData = new FormData();

    formData.append('account_id', accountId);
    formData.append('attendees_ids', convertedAttendeesIds.join(','));
    formData.append('text', message);

    appendUnipileChatAttachments(formData, attachments);
    appendUnipileVoiceMessage(formData, voiceMessage);

    if (videoMessage) {
      formData.append('video_message', videoMessage);
    }

    if (subject) {
      formData.append('subject', subject);
    }

    // InMail: sales_navigator lands replies in the SN mailbox (ACw attendees).
    if (isInMail) {
      formData.append('linkedin[api]', linkedinApi);
      formData.append('linkedin[inmail]', 'true');
    }

    console.log("This is the form data!!!", formData);
    return this.withLinkedinChatSendLimit(accountId, isInMail, () =>
      this.makeRequest('/api/v1/chats', 'POST', formData, true),
    );
  }

  /**
   * Check if provider_id is a LinkedIn URL or proper format
   */
  private isLinkedInUrl(providerId: string): boolean {
    return providerId.includes('linkedin.com/in/');
  }

  /**
   * Convert LinkedIn URL to provider_id using Unipile API
   */
  private async convertLinkedInUrlToProviderId(
    accountId: string,
    linkedinUrl: string,
  ): Promise<string> {
    try {
      // Extract the public identifier from the LinkedIn URL
      // e.g., https://www.linkedin.com/in/julien-crepieux/ -> julien-crepieux
      const urlParts = linkedinUrl.split('/in/');
      if (urlParts.length !== 2) {
        throw new Error('Invalid LinkedIn URL format');
      }

      const publicIdentifier = urlParts[1].replace(/\/$/, ''); // Remove trailing slash

      console.log('Converting LinkedIn URL to provider_id:', {
        linkedinUrl,
        publicIdentifier,
      });

      const response = await withAcquiredAccountRateLimit(
        {
          provider: 'linkedin',
          accountId,
          method: 'profile',
        },
        () =>
          this.makeRequest(
            `/api/v1/users/${publicIdentifier}?account_id=${accountId}`,
            'GET',
          ),
      );

      if (response && (response as any).provider_id) {
        console.log('Successfully converted LinkedIn URL to provider_id:', (response as any).provider_id);
        return (response as any).provider_id;
      } else {
        throw new Error('Failed to get provider_id from LinkedIn profile');
      }
    } catch (error) {
      console.error('Error converting LinkedIn URL to provider_id:', error);
      throw error;
    }
  }

  /**
   * Get proper provider_id - either use directly if valid format, or convert from URL
   */
  async resolveProviderId(
    accountId: string,
    providerIdOrUrl: string,
  ): Promise<string> {
    // If it's already a valid LinkedIn provider_id format, use it directly
    if (isValidLinkedInProviderId(providerIdOrUrl)) {
      console.log('Using existing provider_id to which we are getting the provider id!!!', providerIdOrUrl);
      return providerIdOrUrl;
    }
    else{
      console.log('Treating as public identifier to which we are getting the provider id!!!', providerIdOrUrl);
    }

    // If it's a LinkedIn URL, convert it to provider_id
    if (this.isLinkedInUrl(providerIdOrUrl)) {
      console.log('Converting LinkedIn URL to provider_id to which we are getting the provider id!!!', providerIdOrUrl);
      return await this.convertLinkedInUrlToProviderId(accountId, providerIdOrUrl);
    }
    else{
      console.log('Treating as public identifier to which we are getting the provider id!!!', providerIdOrUrl);
    }

    const cachedProviderId = providerIdByPublicIdentifier.get(providerIdOrUrl);

    if (cachedProviderId) {
      return cachedProviderId;
    }

    // If it's neither, assume it's a public identifier and try to get the profile
    console.log('Treating as public identifier:', providerIdOrUrl);
    try {
      const response = await withAcquiredAccountRateLimit(
        {
          provider: 'linkedin',
          accountId,
          method: 'profile',
        },
        () =>
          this.makeRequest(
            `/api/v1/users/${providerIdOrUrl}?account_id=${accountId}`,
            'GET',
          ),
      );

      if (response && (response as any).provider_id) {
        providerIdByPublicIdentifier.set(
          providerIdOrUrl,
          (response as any).provider_id,
        );

        return (response as any).provider_id;
      } else {
        throw new Error('Failed to get provider_id from profile');
      }
    } catch (error) {
      console.error('Error getting provider_id from public identifier:', error);
      throw error;
    }
  }

  private async getProviderId(
    accountId: string,
    providerIdOrUrl: string,
  ): Promise<string> {
    return this.resolveProviderId(accountId, providerIdOrUrl);
  }

  private async withLinkedinChatSendLimit<T>(
    accountId: string,
    isInMail: boolean | undefined,
    fn: () => Promise<T>,
  ): Promise<T> {
    return withAcquiredAccountRateLimit(
      {
        provider: 'linkedin',
        accountId,
        method: isInMail ? 'inmail' : 'message',
      },
      fn,
    );
  }

  /**
   * Send a LinkedIn invitation
   */
  async sendInvitation(
    accountId: string,
    providerId: string,
    message: string,
    actualProviderId?: string,
  ): Promise<any> {
    if (isLinkedinSendSimulated(providerId)) {
      throw new Error('CHAT_SIMULATION is on and this LinkedIn profile is not allowed');
    }

    try {
      // Use the provided actualProviderId if available, otherwise get it
      const finalProviderId = actualProviderId || await this.getProviderId(accountId, providerId);
      console.log("This is the actual provider id to which we are sending the invitation!!!", finalProviderId);
      const data = {
        provider_id: finalProviderId,
        account_id: accountId,
        message: message,
      };

      console.log('LinkedIn invitation data to which we are sending the invitation!!!', data);

      const response = await withAcquiredAccountRateLimit(
        {
          provider: 'linkedin',
          accountId,
          method: 'connection_request',
        },
        () => this.makeRequest('/api/v1/users/invite', 'POST', data),
      );
      console.log('LinkedIn invitation response to which we are sending the invitation!!!', response);
      return response;
    } catch (error) {
      console.error('Error sending LinkedIn invitation:', error);
      throw error;
    }
  }

  /**
   * LinkedIn connection invite for org-chart outreach (job-scoped Unipile account).
   */
  async sendLinkedinInviteForJob(
    apiToken: string,
    candidateJob: Project,
    linkedinProfileIdentifier: string,
    rawMessage: string,
  ): Promise<{ success: boolean; error?: string }> {
    try {
      const accountId = await this.resolveLinkedinUnipileAccountId(
        candidateJob,
        apiToken,
      );
      if (!accountId?.trim()) {
        return { success: false, error: 'LinkedIn Unipile account not configured' };
      }
      const maxLength = 300;
      const message =
        rawMessage.length > maxLength ? rawMessage.slice(0, maxLength) : rawMessage;
      await this.sendInvitation(
        accountId.trim(),
        linkedinProfileIdentifier.trim(),
        message,
      );
      return { success: true };
    } catch (error) {
      console.error('sendLinkedinInviteForJob error:', error);
      return {
        success: false,
        error:
          error instanceof Error ? error.message : 'LinkedIn invitation failed',
      };
    }
  }

  /**
   * LinkedIn connection invite using workspace / member Unipile account (no job required).
   */
  async sendLinkedinInviteForWorkspace(
    apiToken: string,
    linkedinProfileIdentifier: string,
    rawMessage: string,
  ): Promise<{ success: boolean; error?: string }> {
    try {
      const workspaceId =
        await this.workspaceQueryService.getWorkspaceIdFromToken(apiToken);
      let accountId: string | null = null;
      if (this.workspaceMemberUnipileService) {
        const memberId =
          await this.workspaceQueryService.getWorkspaceMemberIdFromToken(
            apiToken,
          );
        if (memberId?.trim()) {
          accountId =
            await this.workspaceMemberUnipileService.getWorkspaceMemberUnipileAccountId(
              memberId.trim(),
              workspaceId,
              apiToken,
              'linkedin',
            );
        }
      }
      if (!accountId?.trim()) {
        accountId = await this.workspaceQueryService.getWorkspaceApiKey(
          workspaceId,
          'linkedin_unipile_account_id',
        );
      }
      if (!accountId?.trim()) {
        return {
          success: false,
          error: 'LinkedIn Unipile account not configured',
        };
      }
      const maxLength = 300;
      const message =
        rawMessage.length > maxLength
          ? rawMessage.slice(0, maxLength)
          : rawMessage;
      await this.sendInvitation(
        accountId.trim(),
        linkedinProfileIdentifier.trim(),
        message,
      );
      return { success: true };
    } catch (error) {
      console.error('sendLinkedinInviteForWorkspace error:', error);
      return {
        success: false,
        error:
          error instanceof Error ? error.message : 'LinkedIn invitation failed',
      };
    }
  }

  /**
   * Send message or invitation based on response
   */
  async sendMessageOrInvitation(
    whatappUpdateMessageObj: whatappUpdateMessageObjType,
    candidateJob: Project,
    apiToken: string,
    accountId: string,
    attendeesIds: string[],
    message: string,
    attachments?: UnipileChatAttachment[],
    voiceMessage?: any,
    videoMessage?: any,
    subject?: string,
    isInMail?: boolean,
  ): Promise<{ status: 'success' | 'failed'; message?: string; method?: 'message' | 'invitation' }> {
    // Convert all attendee IDs to proper provider_ids and store them for potential reuse
    const convertedAttendeesIds: string[] = [];

    if (attendeesIds.some((attendeeId) => isLinkedinSendSimulated(attendeeId))) {
      throw new Error('CHAT_SIMULATION is on and this LinkedIn profile is not allowed');
    }


    try {
      console.log("This is the account id to which we are sending the message or invitation!!!", accountId);
      console.log("This is the attendees ids to which we are sending the message or invitation!!!", attendeesIds);

      for (let i = 0; i < attendeesIds.length; i++) {
        const attendeeId = attendeesIds[i];
        const convertedId = await this.getProviderId(accountId, attendeeId);
        convertedAttendeesIds.push(convertedId);

        // Wait 1 second before the next request (except for the last one)
        if (i < attendeesIds.length - 1) {
          await new Promise(resolve => setTimeout(resolve, 1000));
        }
      }
      console.log("This is the converted attendees ids to which we are sending the message!!!", convertedAttendeesIds);
      console.log("This is the converted attendees ids length!!!", convertedAttendeesIds.length);

      // First try to send a message using the converted provider IDs
      const formData = new FormData();

      formData.append('account_id', accountId);
      formData.append('attendees_ids', convertedAttendeesIds.join(','));
      formData.append('text', message);

      appendUnipileChatAttachments(formData, attachments);
      appendUnipileVoiceMessage(formData, voiceMessage);

      if (videoMessage) {
        formData.append('video_message', videoMessage);
      }

      if (subject) {
        formData.append('subject', subject);
      }

      // Add LinkedIn InMail specific parameters
      if (isInMail) {
        formData.append('linkedin[api]', 'classic');
        formData.append('linkedin[inmail]', 'true');
      }

      console.log("This is the form data!!!", formData);
      const response = await this.withLinkedinChatSendLimit(
        accountId,
        isInMail,
        () => this.makeRequest('/api/v1/chats', 'POST', formData, true),
      );

      console.log('LinkedIn message sent successfully:', response);
      return { status: 'success', method: 'message' };
    } catch (error: any) {
      console.log('LinkedIn message failed, checking for subscription error:', error.response?.data);

      // Check if it's a subscription required error (403) or no connection error (422)
      if ((error.response?.status === 403 &&
           error.response?.data?.type === 'errors/subscription_required') ||
          (error.response?.status === 422 &&
           error.response?.data?.type === 'errors/no_connection_with_recipient')) {

        console.log('Subscription required or no connection, sending invitation instead');

        try {
          // Truncate message for LinkedIn invitation (max 300 characters)
          const truncatedMessage = await this.truncateLinkedInInvitationMessage(message, whatappUpdateMessageObj, candidateJob, apiToken);

          // Send invitation to each attendee using the already converted provider IDs
          for (let i = 0; i < attendeesIds.length; i++) {
            const attendeeId = attendeesIds[i];
            const convertedId = convertedAttendeesIds[i];
            await this.sendInvitation(accountId, attendeeId, truncatedMessage, convertedId);
          }

          console.log('LinkedIn invitations sent successfully');
          return { status: 'success', method: 'invitation' };
        } catch (inviteError: any) {
          console.error('LinkedIn invitation failed:', inviteError.response?.data || inviteError.message);
          return {
            status: 'failed',
            message: 'Failed to send both message and invitation'
          };
        }
      } else {
        console.error('LinkedIn message failed with non-subscription error:', error.response?.data || error.message);
        return {
          status: 'failed',
          message: error.response?.data?.detail || error.message
        };
      }
    }
  }

  /**
   * Send LinkedIn message via API (similar to Facebook WhatsApp API)
   */
  async sendLinkedinMessageVIAUnipileAPI(
    whatappUpdateMessageObj: whatappUpdateMessageObjType,
    candidate: CandidateNode,
    candidateJob: Project,
    mostRecentMessageArr: ChatHistoryItem[],
    chatControl: ChatControlsObjType,
    apiToken: string,
  ): Promise<{ status: 'success' | 'failed'; message?: string }> {
    console.log('Sending LinkedIn message via Unipile API');

    try {
      if (!candidate) {
        console.log('Candidate node not found, cannot proceed with sending the message');
        return { status: 'failed', message: 'Candidate node not found' };
      }

      const linkedinAccountId = await this.resolveLinkedinUnipileAccountId(
        candidateJob,
        apiToken,
        candidate?.id,
      );

      if (!linkedinAccountId) {
        console.log(
          'LinkedIn account ID not found for job recruiter or workspace settings',
        );
        return { status: 'failed', message: 'LinkedIn account not configured' };
      }

      // Get the LinkedIn profile ID for the candidate
      const linkedinProfileId = candidate.people?.linkedinLink?.primaryLinkUrl?.split('/').pop();

      if (!linkedinProfileId) {
        console.log('LinkedIn profile ID not found for candidate');
        return { status: 'failed', message: 'LinkedIn profile not found for candidate' };
      }

      const messageText = whatappUpdateMessageObj.messages[0].content;

      console.log('Sending LinkedIn message to which we are sending the message!!!', {
        accountId: linkedinAccountId,
        attendeeId: linkedinProfileId,
        message: messageText,
      });

      // Send message or invitation
      const result = await this.sendMessageOrInvitation(
        whatappUpdateMessageObj,
        candidateJob,
        apiToken,
        linkedinAccountId,
        [linkedinProfileId],
        messageText,

      );

      if (result.status === 'success') {
        // Update chat history
        const whatappUpdateMessageObjAfterUpdate = await new FilterCandidates(
          this.workspaceQueryService,
          this.staticGraphQLService,
        ).updateChatHistoryObjCreateChatMessageObj(
          `linkedin_${Date.now()}`,
          candidate,
          mostRecentMessageArr,
          chatControl,
          apiToken,
        );

        await new UpdateChat(
          this.workspaceQueryService,
          this.staticGraphQLService,
        ).updateCandidateEngagementDataInTable(
          candidate,
          whatappUpdateMessageObjAfterUpdate,
          apiToken,
        );

        const isInvitation = result.method === 'invitation';

        await new UpdateChat(
          this.workspaceQueryService,
          this.staticGraphQLService,
        ).updateCandidateEngagementStatus(
          candidate,
          whatappUpdateMessageObj,
          apiToken,
          {
            messagingChannelOverride: MessagingChannel.LINKEDIN_CONNECT,
            skipOutreachMaterialize: isInvitation,
          },
        );

        if (isInvitation) {
          await materializeCandidateEventWithGraphQL({
            staticGraphQLService: this.staticGraphQLService,
            candidateId: candidate.id,
            event: 'connection_sent',
            apiToken,
            messagingChannel: MessagingChannel.LINKEDIN_CONNECT,
            companyId:
              candidate.project?.company?.companyId ??
              candidate.project?.company?.id,
          });
        }
      }

      return result;
    } catch (error) {
      console.error('Error sending LinkedIn message via Unipile API:', error);
      return { status: 'failed', message: 'Error sending LinkedIn message' };
    }
  }

  /**
   * Send LinkedIn InMail via API
   */
  async sendLinkedinInMailVIAUnipileAPI(
    whatappUpdateMessageObj: whatappUpdateMessageObjType,
    candidate: CandidateNode,
    candidateJob: Project,
    mostRecentMessageArr: ChatHistoryItem[],
    chatControl: ChatControlsObjType,
    apiToken: string,
  ): Promise<{ status: 'success' | 'failed'; message?: string }> {
    console.log('Sending LinkedIn InMail via Unipile API');

    try {
      if (!candidate) {
        console.log('Candidate node not found, cannot proceed with sending the InMail');
        return { status: 'failed', message: 'Candidate node not found' };
      }

      const linkedinAccountId = await this.resolveLinkedinUnipileAccountId(
        candidateJob,
        apiToken,
        candidate?.id,
      );

      if (!linkedinAccountId) {
        console.log(
          'LinkedIn account ID not found for job recruiter or workspace settings',
        );
        return { status: 'failed', message: 'LinkedIn account not configured' };
      }

      // Get the LinkedIn profile ID for the candidate
      const linkedinProfileId = candidate.people?.linkedinLink?.primaryLinkUrl?.split('/').pop();

      if (!linkedinProfileId) {
        console.log('LinkedIn profile ID not found for candidate');
        return { status: 'failed', message: 'LinkedIn profile not found for candidate' };
      }

      const messageText = whatappUpdateMessageObj.messages[0].content;

      console.log('Sending LinkedIn InMail:', {
        accountId: linkedinAccountId,
        attendeeId: linkedinProfileId,
        message: messageText,
      });

      // Send InMail (with isInMail = true)
      const result = await this.sendMessageOrInvitation(
        whatappUpdateMessageObj,
        candidateJob,
        apiToken,
        linkedinAccountId,
        [linkedinProfileId],
        messageText,
        undefined, // attachments
        undefined, // voiceMessage
        undefined, // videoMessage
        undefined, // subject
        true, // isInMail = true
      );

      if (result.status === 'success') {
        // Update chat history
        const whatappUpdateMessageObjAfterUpdate = await new FilterCandidates(
          this.workspaceQueryService,
          this.staticGraphQLService,
        ).updateChatHistoryObjCreateChatMessageObj(
          `linkedin_inmail_${Date.now()}`,
          candidate,
          mostRecentMessageArr,
          chatControl,
          apiToken,
        );

        await new UpdateChat(
          this.workspaceQueryService,
          this.staticGraphQLService,
        ).updateCandidateEngagementDataInTable(
          candidate,
          whatappUpdateMessageObjAfterUpdate,
          apiToken,
        );

        const updateCandidateStatusObj = await new UpdateChat(
          this.workspaceQueryService,
          this.staticGraphQLService,
        ).updateCandidateEngagementStatus(
          candidate,
          whatappUpdateMessageObj,
          apiToken,
          { messagingChannelOverride: MessagingChannel.LINKEDIN_INMAIL },
        );
      }

      return result;
    } catch (error) {
      console.error('Error sending LinkedIn InMail via Unipile API:', error);
      return { status: 'failed', message: 'Error sending LinkedIn InMail' };
    }
  }

  /**
   * Send LinkedIn attachment message
   */
  async sendLinkedinAttachmentMessage(
    attachmentMessage: {
      phoneNumberTo: string;
      phoneNumberFrom: string;
      fileData: {
        fileName: string;
        filePath: string;
        mimetype: string;
        fileBuffer?: any;
      };
      message?: string;
    },
    candidate: CandidateNode,
    candidateJob: Project,
    apiToken: string,
  ): Promise<{ status: 'success' | 'failed'; message?: string }> {
    let linkedinAccountId: string | null = null;
    let linkedinProfileId: string | undefined = undefined;
    let actualProviderId: string | null = null;

    try {
      console.log('Sending LinkedIn attachment message:', attachmentMessage);

      linkedinAccountId = await this.resolveLinkedinUnipileAccountId(
        candidateJob,
        apiToken,
        candidate?.id,
      );

      if (!linkedinAccountId) {
        console.log(
          'LinkedIn account ID not found for job recruiter or workspace settings',
        );
        return { status: 'failed', message: 'LinkedIn account not configured' };
      }

      linkedinProfileId = candidate.people?.linkedinLink?.primaryLinkUrl?.split('/').pop();

      if (!linkedinProfileId) {
        console.log('LinkedIn profile ID not found for candidate');
        return { status: 'failed', message: 'LinkedIn profile not found for candidate' };
      }

      // Convert LinkedIn profile ID to proper provider_id if needed
      actualProviderId = await this.getProviderId(linkedinAccountId, linkedinProfileId);

      const messageText = attachmentMessage.message ||
        `Sharing ${attachmentMessage.fileData.fileName} with you`;

      // Create FormData for attachment
      const formData = new FormData();

      formData.append('account_id', linkedinAccountId);
      formData.append('attendees_ids', actualProviderId);
      formData.append('text', messageText);

      // Add the file attachment
      if (attachmentMessage.fileData.fileBuffer) {
        formData.append('attachments', attachmentMessage.fileData.fileBuffer, {
          filename: attachmentMessage.fileData.fileName,
          contentType: attachmentMessage.fileData.mimetype,
        });
      }

      console.log('Sending LinkedIn message with attachment:', {
        accountId: linkedinAccountId,
        attendeeId: actualProviderId,
        message: messageText,
        fileName: attachmentMessage.fileData.fileName,
      });

      // Send message with attachment
      const response = await this.withLinkedinChatSendLimit(
        linkedinAccountId,
        false,
        () => this.makeRequest('/api/v1/chats', 'POST', formData, true),
      );

      console.log('LinkedIn attachment message sent successfully:', response);
      return { status: 'success' };
    } catch (error: any) {
      console.log('LinkedIn attachment message failed, checking for subscription error:', error.response?.data);

      // Check if it's a subscription required error (403) or no connection error (422)
      if ((error.response?.status === 403 &&
           error.response?.data?.type === 'errors/subscription_required') ||
          (error.response?.status === 422 &&
           error.response?.data?.type === 'errors/no_connection_with_recipient')) {

        console.log('Subscription required or no connection, sending invitation instead');

        try {
          // Send invitation as fallback using the already fetched provider ID
          const messageText = attachmentMessage.message ||
            `Sharing ${attachmentMessage.fileData.fileName} with you`;

          if (linkedinAccountId && linkedinProfileId && actualProviderId) {
            await this.sendInvitation(linkedinAccountId, linkedinProfileId, messageText, actualProviderId);
            console.log('LinkedIn invitation sent successfully');
            return { status: 'success' };
          } else {
            return { status: 'failed', message: 'Required LinkedIn account or profile not found' };
          }
        } catch (inviteError: any) {
          console.error('LinkedIn invitation failed:', inviteError.response?.data || inviteError.message);
          return {
            status: 'failed',
            message: 'Failed to send both message and invitation'
          };
        }
      } else {
        console.error('LinkedIn attachment message failed with non-subscription error:', error.response?.data || error.message);
        return {
          status: 'failed',
          message: error.response?.data?.detail || error.message
        };
      }
    }
  }

  /**
   * Send LinkedIn InMail attachment message
   */
  async sendLinkedinInMailAttachmentMessage(
    attachmentMessage: {
      phoneNumberTo: string;
      phoneNumberFrom: string;
      fileData: {
        fileName: string;
        filePath: string;
        mimetype: string;
        fileBuffer?: any;
      };
      message?: string;
    },
    candidate: CandidateNode,
    candidateJob: Project,
    apiToken: string,
  ): Promise<{ status: 'success' | 'failed'; message?: string }> {
    let linkedinAccountId: string | null = null;
    let linkedinProfileId: string | undefined = undefined;
    let actualProviderId: string | null = null;

    try {
      console.log('Sending LinkedIn InMail attachment message:', attachmentMessage);

      linkedinAccountId = await this.resolveLinkedinUnipileAccountId(
        candidateJob,
        apiToken,
        candidate?.id,
      );

      if (!linkedinAccountId) {
        console.log(
          'LinkedIn account ID not found for job recruiter or workspace settings',
        );
        return { status: 'failed', message: 'LinkedIn account not configured' };
      }

      linkedinProfileId = candidate.people?.linkedinLink?.primaryLinkUrl?.split('/').pop();

      if (!linkedinProfileId) {
        console.log('LinkedIn profile ID not found for candidate');
        return { status: 'failed', message: 'LinkedIn profile not found for candidate' };
      }

      // Convert LinkedIn profile ID to proper provider_id if needed
      actualProviderId = await this.getProviderId(linkedinAccountId, linkedinProfileId);

      const messageText = attachmentMessage.message ||
        `Sharing ${attachmentMessage.fileData.fileName} with you`;

      let apiType = "classic";
        if (linkedinProfileId.includes("sales")){
          apiType = "sales_navigator";
        } else if (linkedinProfileId.includes("talent")){
          apiType = "recruiter";
        } else {
          apiType = "classic";
        }
      // Create FormData for InMail attachment
      const formData = new FormData();

      formData.append('account_id', linkedinAccountId);
      formData.append('attendees_ids', actualProviderId);
      formData.append('text', messageText);

      // Add LinkedIn InMail specific parameters
      formData.append('linkedin[api]', apiType);
      formData.append('linkedin[inmail]', 'true');

      // Add the file attachment
      if (attachmentMessage.fileData.fileBuffer) {
        formData.append('attachments', attachmentMessage.fileData.fileBuffer, {
          filename: attachmentMessage.fileData.fileName,
          contentType: attachmentMessage.fileData.mimetype,
        });
      }

      console.log('Sending LinkedIn InMail with attachment:', {
        accountId: linkedinAccountId,
        attendeeId: actualProviderId,
        message: messageText,
        fileName: attachmentMessage.fileData.fileName,
      });

      // Send InMail with attachment
      const response = await this.withLinkedinChatSendLimit(
        linkedinAccountId,
        true,
        () => this.makeRequest('/api/v1/chats', 'POST', formData, true),
      );

      console.log('LinkedIn InMail attachment message sent successfully:', response);
      return { status: 'success' };
    } catch (error: any) {
      console.log('LinkedIn InMail attachment message failed, checking for subscription error:', error.response?.data);

      // Check if it's a subscription required error (403) or no connection error (422)
      if ((error.response?.status === 403 &&
           error.response?.data?.type === 'errors/subscription_required') ||
          (error.response?.status === 422 &&
           error.response?.data?.type === 'errors/no_connection_with_recipient')) {

        console.log('Subscription required or no connection, sending invitation instead');

        try {
          // Send invitation as fallback using the already fetched provider ID
          const messageText = attachmentMessage.message ||
            `Sharing ${attachmentMessage.fileData.fileName} with you`;

          if (linkedinAccountId && linkedinProfileId && actualProviderId) {
            await this.sendInvitation(linkedinAccountId, linkedinProfileId, messageText, actualProviderId);
            console.log('LinkedIn invitation sent successfully');
            return { status: 'success' };
          } else {
            return { status: 'failed', message: 'Required LinkedIn account or profile not found' };
          }
        } catch (inviteError: any) {
          console.error('LinkedIn invitation failed:', inviteError.response?.data || inviteError.message);
          return {
            status: 'failed',
            message: 'Failed to send both InMail and invitation'
          };
        }
      } else {
        console.error('LinkedIn InMail attachment message failed with non-subscription error:', error.response?.data || error.message);
        return {
          status: 'failed',
          message: error.response?.data?.detail || error.message
        };
      }
    }
  }
}
