import { UpdateChat } from 'src/engine/core-modules/arx-chat/services/candidate-engagement/update-chat';
import { MessagingControls } from 'src/engine/core-modules/arx-chat/services/messaging-controls';
import { WorkspaceMemberArxService } from 'src/engine/core-modules/arx-chat/services/workspace-member-arx.service';
import { WorkspaceMemberUnipileService } from 'src/engine/core-modules/arx-chat/services/workspace-member-unipile.service';
import { AttachmentProcessingService } from 'src/engine/core-modules/arx-chat/utils/attachment-processes';
import {
  MessagingChannel,
  messagingChannelEquals,
  toMessagingChannelTransportKey,
} from 'src/engine/core-modules/arx-chat/utils/messaging-channel.util';
import { StaticGraphQLService } from 'src/engine/core-modules/graphql/static-graphql.service';
import { WorkspaceQueryService } from 'src/engine/core-modules/workspace-modifications/workspace-modifications.service';
import {
    CandidateNode,
    ChatControlsObjType,
    getCandidateLastEngagementChatControl,
    Project,
    whatappUpdateMessageObjType
} from 'twenty-shared';
import { v4 as uuidv4 } from 'uuid';
export class ToolCallsProcessing {
  constructor(
    private readonly workspaceQueryService: WorkspaceQueryService,
    private readonly staticGraphQLService: StaticGraphQLService,
    private readonly workspaceMemberUnipileService?: WorkspaceMemberUnipileService,
  ) {}
  async shareJDtoCandidate(
    candidate: CandidateNode,
    candidateJob: Project,
    chatControl: ChatControlsObjType,
    apiToken: string,
  ) {
    console.log(
      'This is the person for which we are trying to send the JD:',
      candidate,
    );
    const candidateId = candidate?.id;

    console.log(
      'Filtered candidate:',
      candidate,
    );

    console.log(
      'This is the candidateID for which we are trying to send the JD:',
      candidateId,
    );
    const projectId = candidateJob?.id;

    console.log(
      'This is the projectId for which we are trying to send the JD:',
      projectId,
    );

    const jobAttachments =
      (await new AttachmentProcessingService(this.staticGraphQLService).fetchAllAttachmentsByProjectId(
        projectId,
        apiToken,
      )) ?? [];

    // console.log('Project Attachments:', jobAttachments);
    const attachment = jobAttachments?.node;

    if (!attachment) {
      console.log('No attachments found for this job');
      return 'Could not share the JD: this project has no JD attachment. Tell the recruiter the project needs a JD attached.';
    }

    await new MessagingControls(
      this.workspaceQueryService,
      this.staticGraphQLService,
      this.workspaceMemberUnipileService,
    ).sendJDViaWhatsapp(
      candidate,
      candidateJob,
      attachment,
      chatControl,
      apiToken,
    );

    return 'Shared the JD with the candidate.';
  }
  async sendDocumentToCandidate(
    inputs: { attachmentId?: string; name?: string; caption?: string },
    candidate: CandidateNode,
    candidateJob: Project,
    chatControl: ChatControlsObjType,
    apiToken: string,
  ) {
    const candidateId = candidate?.id;
    const projectId = candidateJob?.id;

    if (!candidateId) {
      return 'Could not send the document: candidate not found.';
    }

    const attachmentProcessing = new AttachmentProcessingService(
      this.staticGraphQLService,
    );

    let attachment: Record<string, unknown> | undefined;

    if (inputs?.attachmentId) {
      const tagged = await attachmentProcessing.fetchAttachmentsByTarget(
        { targetCandidateId: candidateId },
        apiToken,
      );
      attachment = tagged.find((item) => item.id === inputs.attachmentId);
    }

    if (!attachment) {
      const tagged = await attachmentProcessing.fetchAttachmentsByTarget(
        { targetCandidateId: candidateId },
        apiToken,
      );
      const wantedName = inputs?.name?.trim().toLowerCase();

      attachment = wantedName
        ? tagged.find((item) =>
            (item.name ?? '').toLowerCase().includes(wantedName),
          )
        : tagged[0];
    }

    if (!attachment) {
      return 'Could not send the document: no matching attachment is tagged to this candidate. Ask the recruiter to share the document first.';
    }

    await new MessagingControls(
      this.workspaceQueryService,
      this.staticGraphQLService,
      this.workspaceMemberUnipileService,
    ).sendJDViaWhatsapp(
      candidate,
      candidateJob,
      attachment as never,
      chatControl,
      apiToken,
    );

    return `Sent the document "${attachment.name ?? 'document'}" to the candidate.`;
  }

  async updateCandidateStatus(
    candidate: CandidateNode,
    status: string,
    apiToken: string,
  ) {
    console.log( 'Updating the candidate status::', status, 'aipi token:', apiToken );
    const candidateId = candidate?.id;

    console.log(
      'This is the candidateID for which we are trying to update the status:',
      candidateId,
    );
    const candidateJob: Project = candidate?.project;
    const workspaceMember = await new WorkspaceMemberArxService(this.staticGraphQLService).getByProject(candidateJob, apiToken);
    if (!workspaceMember) {
      throw new Error('Workspace member not found for job');
    }

    let phoneNumberFrom: string = '';
    if (
      messagingChannelEquals(
        candidate?.messagingChannel,
        MessagingChannel.LINKEDIN_CONNECT,
      )
    ) {
      phoneNumberFrom = candidate?.people?.linkedinLink?.primaryLinkUrl ?? '';
    } else if (candidate?.people?.phones?.primaryPhoneNumber) {
      phoneNumberFrom = candidate.people.phones.primaryPhoneNumber.length == 10
          ? '91' + candidate.people.phones.primaryPhoneNumber
          : candidate.people.phones.primaryPhoneNumber;
    } else {
      console.warn('No phone number found for candidate, using empty string');
    }

    let phoneNumberTo: string = workspaceMember.phoneNumber ?? '';

    if (
      messagingChannelEquals(
        candidate?.messagingChannel,
        MessagingChannel.LINKEDIN_CONNECT,
      )
    ) {
      phoneNumberTo = workspaceMember.linkedinUrl || '';
    } else {
      phoneNumberTo = workspaceMember.phoneNumber ?? '';
    }
    const whatappUpdateMessageObj: whatappUpdateMessageObjType = {
    // executorResultObj: {},
    id: uuidv4(),
    whatsappMessageType: '',
    candidateProfile: candidate,
    candidateFirstName: candidate?.name,
    lastEngagementChatControl: getCandidateLastEngagementChatControl(candidate),
    phoneNumberFrom:
      phoneNumberFrom,
    phoneNumberTo: phoneNumberTo,
    messages: [{ content: status }],
    messageType: status,
    messageObj: [],
    whatsappDeliveryStatus: 'updateCandidateStatus',
    typeOfMessage:
      toMessagingChannelTransportKey(candidate?.messagingChannel) ||
      process.env.DEFAULT_WHATSAPP_CLIENT ||
      'whatsapp-unipile',
    externalMessageId: 'updateCandidateStatus',
  };

  const updateCandidateStatusObj = await new UpdateChat(
    this.workspaceQueryService,
    this.staticGraphQLService,
  ).updateCandidateProfileStatus(
    candidate,
    whatappUpdateMessageObj,
    apiToken,
  );

  console.log(
    'This is the updateCandidateStatusObj:',
    updateCandidateStatusObj,
  );

  return 'Updated the candidate profile with the status.';
  }

  async scheduleCandidateInterview(
    candidate: CandidateNode,
    candidateJob: Project,
    status: string,
    apiToken: string,
  ) {
    console.log('Updating the candidate interview schedule');
    const candidateId = candidate?.id;

    console.log(
      'This is the candidateID for which we are trying to update the status:',
      candidateId,
    );

    const workspaceMember = await new WorkspaceMemberArxService(this.staticGraphQLService).getByProject(candidateJob, apiToken);
    if (!workspaceMember) {
      throw new Error('Workspace member not found for job');
    }

    const candidateProfileObj = candidate



    let phoneNumberFrom: string = '';
    if (
      messagingChannelEquals(
        candidate?.messagingChannel,
        MessagingChannel.LINKEDIN_CONNECT,
      )
    ) {
      phoneNumberFrom = candidate?.people?.linkedinLink?.primaryLinkUrl ?? '';
    } else if (candidate?.people?.phones?.primaryPhoneNumber) {
      phoneNumberFrom = candidate.people.phones.primaryPhoneNumber.length == 10
          ? '91' + candidate.people.phones.primaryPhoneNumber
          : candidate.people.phones.primaryPhoneNumber;
    } else {
      console.warn('No phone number found for candidate, using empty string');
    }

    let phoneNumberTo: string = workspaceMember.phoneNumber ?? '';

    if (
      messagingChannelEquals(
        candidate?.messagingChannel,
        MessagingChannel.LINKEDIN_CONNECT,
      )
    ) {
      phoneNumberTo = workspaceMember.linkedinUrl || '';
    } else {
      phoneNumberTo = workspaceMember.phoneNumber ?? '';
    }





    const whatappUpdateMessageObj: whatappUpdateMessageObjType = {
      // executorResultObj: {},
      id: uuidv4(),
      whatsappMessageType: '',
      candidateProfile: candidate,
      candidateFirstName: candidate?.name,
      phoneNumberFrom:
        phoneNumberFrom,
      lastEngagementChatControl: getCandidateLastEngagementChatControl(candidate),
      phoneNumberTo: phoneNumberTo,
      messages: [{ content: status }],
      messageType: status,
      messageObj: [],
      whatsappDeliveryStatus: 'scheduleCandidateInterview',
      externalMessageId: 'scheduleCandidateInterview',
      typeOfMessage:
        toMessagingChannelTransportKey(candidate?.messagingChannel) ||
        process.env.DEFAULT_WHATSAPP_CLIENT ||
        'whatsapp-unipile',
    };
    const updateCandidateStatusObj = await new UpdateChat(
      this.workspaceQueryService,
      this.staticGraphQLService,
    ).updateCandidateProfileStatus(
      candidateProfileObj,
      whatappUpdateMessageObj,
      apiToken,
    );

    return 'Updated the candidate interview schedule.';
  }

  async updateAnswerInDatabase(
    candidate: CandidateNode,
    AnswerMessageObj: any,
    candidateJob: Project,
    apiToken: string,
  ) {
    console.log('Updating the candidate answer in database');
    const candidateId = candidate?.id;

    console.log(
      'This is the candidateID for which we are trying to update the status:',
      candidateId,
    );
    const candidateProfileObj = candidate;
    const updateCandidateStatusObj = await new UpdateChat(
      this.workspaceQueryService,
      this.staticGraphQLService,
    ).updateCandidateAnswer(candidateProfileObj, AnswerMessageObj, apiToken);

    return 'Updated the candidate answer in the database.';
  }
}
