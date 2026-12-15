import { Controller, Get, Post, Req, UseGuards } from '@nestjs/common';

import {
    CandidateNode,
    ChatControlsObjType,
    ChatHistoryItem,
    ChatRequestBody,
    PersonNode,
    Project,
    SendWhatsappUtilityMessageObjectType,
    sendWhatsappTemplateMessageObjectType,
    workspaceMemberDisplayName,
    workspaceMemberFirstName,
} from 'twenty-shared';
import {
  getCandidateLastEngagementChatControl,
  toCandidateSource,
} from 'twenty-shared/arx';

import { FilterCandidates } from 'src/engine/core-modules/arx-chat/services/candidate-engagement/filter-candidates';
import { UpdateChat } from 'src/engine/core-modules/arx-chat/services/candidate-engagement/update-chat';
import { WorkspaceMemberArxService } from 'src/engine/core-modules/arx-chat/services/workspace-member-arx.service';
import { FacebookWhatsappChatApi } from 'src/engine/core-modules/arx-chat/services/whatsapp-api/facebook-whatsapp/facebook-whatsapp-api';
import { WhatsappTemplateMessages } from 'src/engine/core-modules/arx-chat/services/whatsapp-api/facebook-whatsapp/whatsapp-template-messages';
import { StaticGraphQLService } from 'src/engine/core-modules/graphql/static-graphql.service';
import { WorkspaceQueryService } from 'src/engine/core-modules/workspace-modifications/workspace-modifications.service';
import { JwtAuthGuard } from 'src/engine/guards/jwt-auth.guard';

@Controller('meta-whatsapp-controller')
export class MetaWhatsappController {
  constructor(private readonly workspaceQueryService: WorkspaceQueryService,
    private readonly staticGraphQLService: StaticGraphQLService,
  ) {}



  @Post('send-template-message')
  @UseGuards(JwtAuthGuard)
  async sendTemplateMessage(@Req() request: any): Promise<object> {
    try {
      const requestBody = request.body as any;
      const apiToken = request.headers.authorization.split(' ')[1];

        const personObj: PersonNode | undefined = await new FilterCandidates(
          this.workspaceQueryService,
          this.staticGraphQLService,
        ).getPersonDetailsByPhoneNumber(requestBody.phoneNumberTo, apiToken);

      console.log(
        'This is the process.env.SERVER_BASE_URL:',
        process.env.SERVER_BASE_URL,
      );

      const candidateNode: CandidateNode | undefined =
        personObj?.candidates?.edges[0]?.node;

      const candidateJob: Project | undefined = candidateNode?.project;
      const workspaceMemberArxService = new WorkspaceMemberArxService(
        this.staticGraphQLService,
      );
      const workspaceMember = await workspaceMemberArxService.getByProject(
        candidateJob as Project,
        apiToken,
      );
      if (!workspaceMember) {
        throw new Error('Workspace member not found for job');
      }

      const workspaceCompany =
        await workspaceMemberArxService.getWorkspaceCompanyProfile(apiToken);

      const sendTemplateMessageObj = {
        recipient:
          personObj?.phones?.primaryPhoneNumber?.length == 10
            ? '91' + personObj?.phones?.primaryPhoneNumber
            : personObj?.phones?.primaryPhoneNumber,
        template_name: requestBody.templateName,
        candidateFirstName: personObj?.name?.firstName,
        recruiterName: workspaceMemberDisplayName(workspaceMember),
        recruiterFirstName: workspaceMemberFirstName(workspaceMember),
        recruiterJobTitle: workspaceMember.jobTitle || '',
        recruiterCompanyName: workspaceCompany.companyName || '',
        recruiterCompanyDescription: workspaceCompany.summary || '',
        jobPositionName: personObj?.candidates?.edges[0]?.node?.project?.name,
        companyName: personObj?.candidates?.edges.filter(
          (edge) => edge.node.project.id === candidateJob?.id,
        )[0]?.node?.project?.company?.name,
        descriptionOneliner:
          personObj?.candidates?.edges.filter(
            (edge) => edge.node.project.id === candidateJob?.id,
          )[0]?.node?.project?.companyDetails || '',
        jobCode: personObj?.candidates?.edges.filter(
          (edge) => edge.node.project.id === candidateJob?.id,
        )[0]?.node?.project?.jobCode,
        jobLocation: personObj?.candidates?.edges.filter(
          (edge) => edge.node.project.id === candidateJob?.id,
        )[0]?.node?.project?.jobLocation,
        videoInterviewLink:
          (process.env.SERVER_BASE_URL || '') +
            personObj?.candidates?.edges[0]?.node?.videoInterview?.edges[0]
              ?.node?.interviewLink?.primaryLinkUrl || '',
        candidateSource: toCandidateSource(candidateNode?.source) || 'Apna',
      };

      console.log(
        'This is the sendTemplateMessageObj:',
        sendTemplateMessageObj,
      );

      const response = await new FacebookWhatsappChatApi(
        this.workspaceQueryService,
        this.staticGraphQLService,
      ).sendWhatsappUtilityMessage(sendTemplateMessageObj as SendWhatsappUtilityMessageObjectType, apiToken);
      const utilityMessage =
        await new WhatsappTemplateMessages().getUpdatedUtilityMessageObj(
          sendTemplateMessageObj as SendWhatsappUtilityMessageObjectType,
        );
      // const whatsappTemplateMessageSent = await new WhatsappTemplateMessages().generateMessage(requestBody.templateName, sendTemplateMessageObj);
      const mostRecentMessageArr: ChatHistoryItem[] =
        personObj?.candidates?.edges[0]?.node?.chatMessages?.edges[0]?.node
          ?.messageObj;

      console.log('This is the mostRecentMessageArr:', mostRecentMessageArr);
      const chatControl = {
        chatControlType: getCandidateLastEngagementChatControl(candidateNode),
      };

      mostRecentMessageArr.push({
        role: 'user',
        content: requestBody.templateName,
      });
      const whatappUpdateMessageObj = await new FilterCandidates(
        this.workspaceQueryService,
        this.staticGraphQLService,
      ).updateChatHistoryObjCreateChatMessageObj(
        'success',
        candidateNode as CandidateNode,
        mostRecentMessageArr,
        chatControl as ChatControlsObjType,
        apiToken,
      );

      await new UpdateChat(
        this.workspaceQueryService,
        this.staticGraphQLService,
      ).updateCandidateEngagementDataInTable(candidateNode as CandidateNode, whatappUpdateMessageObj, apiToken);
      console.log('This is ther esponse:', response.data);
    } catch (error) {
      console.error('Error in sendTemplateMessage:', error);
      throw error;
    }

    return { status: 'success' };
  }

  @Post('template')
  @UseGuards(JwtAuthGuard)
  async create(@Req() request: any): Promise<object> {
    const apiToken = request.headers.authorization.split(' ')[1];

    const sendMessageObj: sendWhatsappTemplateMessageObjectType =
      request.body as unknown as sendWhatsappTemplateMessageObjectType;

    try {
      await new FacebookWhatsappChatApi(
        this.workspaceQueryService,
        this.staticGraphQLService,
      ).sendWhatsappTemplateMessage(sendMessageObj, apiToken);

      return { status: 'success' };
    } catch (error) {
      return {
        status: 'failed',
        message: error instanceof Error ? error.message : String(error),
      };
    }
  }

  @Post('utility')
  @UseGuards(JwtAuthGuard)
  async createUtilityMessage(@Req() request: any): Promise<object> {
    const apiToken = request.headers.authorization.split(' ')[1];

    const sendMessageObj: SendWhatsappUtilityMessageObjectType =
      request.body as unknown as SendWhatsappUtilityMessageObjectType;

    try {
      await new FacebookWhatsappChatApi(
        this.workspaceQueryService,
        this.staticGraphQLService,
      ).sendWhatsappUtilityMessage(sendMessageObj, apiToken);

      return { status: 'success' };
    } catch (error) {
      return {
        status: 'failed',
        message: error instanceof Error ? error.message : String(error),
      };
    }
  }

  @Post('message')
  @UseGuards(JwtAuthGuard)
  async createTextMessage(@Req() request: any): Promise<object> {
    const apiToken = request.headers.authorization.split(' ')[1];

    const sendTextMessageObj: ChatRequestBody = {
      phoneNumberTo: '918411937769',
      phoneNumberFrom: '918411937769',
      messages: 'This is the panda talking',
    };

    new FacebookWhatsappChatApi(
      this.workspaceQueryService,
      this.staticGraphQLService,
    ).sendWhatsappTextMessage(sendTextMessageObj, apiToken);

    return { status: 'success' };
  }


  @Post('uploadFile')
  async uploadFileToFBWAAPI(@Req() request: any): Promise<object> {
    console.log('This is the request body:', request.body);
    const apiToken = request.headers.authorization.split(' ')[1];

    console.log('upload file to meta whatsapp business api');
    const requestBody = request?.body;
    const filePath = requestBody?.filePath;
    const response = await new FacebookWhatsappChatApi(
      this.workspaceQueryService,
      this.staticGraphQLService,
    ).uploadFileToWhatsAppUsingControllerApi(filePath, apiToken);

    return response || {}; // Return an empty object if the response is undefined
  }


  @Get('get-templates')
  @UseGuards(JwtAuthGuard)
  async getTemplates(@Req() request: any): Promise<object> {
    const apiToken = request.headers.authorization.split(' ')[1];
    const templates = await new FacebookWhatsappChatApi(
      this.workspaceQueryService,
      this.staticGraphQLService,
      ).getWhatsappTemplates(apiToken);

    return { templates };
  }
}