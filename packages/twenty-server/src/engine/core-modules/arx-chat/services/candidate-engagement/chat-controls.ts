import {
  CandidateNode,
  ChatControlsObjType,
  ChatRequestBody,
  Project,
  SendWhatsappUtilityMessageObjectType,
  whatappUpdateMessageObjType,
  workspaceMemberDisplayName,
  workspaceMemberFirstName,
} from 'twenty-shared';
import { toCandidateSource } from 'twenty-shared/arx';

import { ToolCallingAgents } from 'src/engine/core-modules/arx-chat/services/llm-agents/tool-calling-agents';
import { FacebookWhatsappChatApi } from 'src/engine/core-modules/arx-chat/services/whatsapp-api/facebook-whatsapp/facebook-whatsapp-api';
import { WhatsappTemplateMessages } from 'src/engine/core-modules/arx-chat/services/whatsapp-api/facebook-whatsapp/whatsapp-template-messages';
import {
  findMissingTemplateVariables,
  nameTemplateVariables,
  REFERRAL_OPENER_TEMPLATE,
} from 'src/engine/core-modules/arx-chat/services/whatsapp-api/facebook-whatsapp/whatsapp-template.registry';
import { WorkspaceMemberArxService } from 'src/engine/core-modules/arx-chat/services/workspace-member-arx.service';
import { WorkspaceMemberUnipileService } from 'src/engine/core-modules/arx-chat/services/workspace-member-unipile.service';
import { CalendarEmailService } from 'src/engine/core-modules/arx-chat/utils/calendar-email';
import { getReferrerName } from 'src/engine/core-modules/arx-chat/utils/get-referrer-name.util';
import { reportIncompleteTemplate } from 'src/engine/core-modules/arx-chat/utils/report-incomplete-template.util';
import { StaticGraphQLService } from 'src/engine/core-modules/graphql/static-graphql.service';
import { WorkspaceQueryService } from 'src/engine/core-modules/workspace-modifications/workspace-modifications.service';

export class ChatControls {
  constructor(
    private readonly workspaceQueryService: WorkspaceQueryService,
    private readonly staticGraphQLService: StaticGraphQLService,
    private readonly workspaceMemberUnipileService?: WorkspaceMemberUnipileService,
    private readonly calendarEmailService?: CalendarEmailService,
  ) {}

  getTools() {
    return new ToolCallingAgents(
      this.workspaceQueryService,
      this.staticGraphQLService,
      this.workspaceMemberUnipileService,
      this.calendarEmailService,
    ).getTools();
  }

  async runChatControlMessageSending(
    whatappUpdateMessageObj: whatappUpdateMessageObjType,
    candidateJob: Project,
    chatControl: ChatControlsObjType,
    candidate: CandidateNode,
    apiToken: string,
  ) {
    let response;

    try {
      const workspaceMemberArxService = new WorkspaceMemberArxService(
        this.staticGraphQLService,
      );
      const workspaceMember = await workspaceMemberArxService.getByProject(
        candidateJob,
        apiToken,
      );
      if (!workspaceMember) {
        throw new Error('Workspace member not found for job');
      }

      const workspaceCompany =
        await workspaceMemberArxService.getWorkspaceCompanyProfile(apiToken);

      // console.log('This is the workspaceMember::', workspaceMember);
      if (
        whatappUpdateMessageObj?.messages[0]?.content
          ?.toLowerCase()
          .includes('recruitment firm') ||
        whatappUpdateMessageObj?.messages[0]?.content
          ?.toLowerCase()
          .includes('video interview as part of the')
      ) {
        console.log('USING TEMPLATE FOR startChat');
        let messageTemplate: string;

        if (
          whatappUpdateMessageObj?.messages[0]?.content
            ?.toLowerCase()
            .includes('recruitment firm')
        ) {
          if (toCandidateSource(candidate.source) === 'referral') {
            messageTemplate = REFERRAL_OPENER_TEMPLATE;
          } else if (chatControl.chatControlType === 'startChat') {
            const currentTimeInIndia = new Date().toLocaleString('en-US', {
              timeZone: 'Asia/Kolkata',
            });
            const currentHourInIndia = new Date(currentTimeInIndia).getHours();

            if (currentHourInIndia >= 17) {
              messageTemplate = 'application03_any_source_passive_chat_any';
            } else {
              messageTemplate = 'application03_any_source_passive_chat_any';
            }
          } else {
            messageTemplate =
              whatappUpdateMessageObj?.whatsappMessageType ||
              'application03_any_source_passive_chat_any';
          }
        } else if (
          whatappUpdateMessageObj?.messages[0]?.content
            ?.toLowerCase()
            .includes('video interview as part of the') &&
          whatappUpdateMessageObj?.messages[0]?.content
            ?.toLowerCase()
            .includes('questions at the link here')
        ) {
          // The video interview is a tool inside startChat now, so the template
          // is chosen by what the message says, not by the stage name
          console.log('USING TEMPLATE FOR the video interview link');
          messageTemplate = 'share_video_interview_link_without_button';
        } else if (
          whatappUpdateMessageObj?.messages[0]?.content
            ?.toLowerCase()
            .includes('and wish to move forward and schedule')
        ) {
          messageTemplate = 'walkin_meeting_scheduling';
        } else {
          messageTemplate = 'application03_any_source_passive_chat_any';
        }
        const videoInterviewLink =
          candidate?.videoInterview?.edges[0]?.node?.interviewLink
            ?.primaryLinkUrl || '';

        console.log('videoInterviewLink::', videoInterviewLink);
        const sendTemplateMessageObj: SendWhatsappUtilityMessageObjectType = {
          recipient: whatappUpdateMessageObj.phoneNumberTo.replace('+', ''),
          template_name: messageTemplate,
          recruiterFirstName: workspaceMemberFirstName(workspaceMember),
          candidateFirstName: whatappUpdateMessageObj.candidateFirstName,
          recruiterName: workspaceMemberDisplayName(workspaceMember),
          recruiterJobTitle: workspaceMember.jobTitle || '',
          recruiterCompanyName: workspaceCompany.companyName || '',
          recruiterCompanyDescription: workspaceCompany.summary || '',
          jobPositionName:
            whatappUpdateMessageObj?.candidateProfile?.project?.name,
          companyName:
            whatappUpdateMessageObj?.candidateProfile?.project?.company?.name,
          descriptionOneliner:
            whatappUpdateMessageObj?.candidateProfile?.project
              ?.companyDetails ||
            whatappUpdateMessageObj?.candidateProfile?.project?.company
              ?.descriptionOneliner ||
            '',
          jobLocation:
            whatappUpdateMessageObj?.candidateProfile?.project?.jobLocation,
          videoInterviewLink: videoInterviewLink,
          candidateSource:
            toCandidateSource(
              whatappUpdateMessageObj?.candidateProfile?.source,
            ) || 'linkedin',
          referrerName: getReferrerName(candidate),
        };

        console.log('sendTemplateMessageObj::', sendTemplateMessageObj);
        const parameters =
          new WhatsappTemplateMessages().getUtilityTemplateParameters(
            sendTemplateMessageObj,
          );
        const missing = findMissingTemplateVariables(
          messageTemplate,
          parameters,
        );

        if (missing.length > 0) {
          throw new Error(
            await reportIncompleteTemplate({
              workspaceId:
                await this.workspaceQueryService.getWorkspaceIdFromToken(
                  apiToken,
                ),
              candidateId: candidate.id,
              templateName: messageTemplate,
              missing,
            }),
          );
        }

        response = await new FacebookWhatsappChatApi(
          this.workspaceQueryService,
          this.staticGraphQLService,
        ).sendWhatsappUtilityMessage(sendTemplateMessageObj, apiToken);

        const sentTurn = whatappUpdateMessageObj.messageObj.at(-1);

        if (sentTurn) {
          sentTurn.template = {
            name: messageTemplate,
            variables: nameTemplateVariables(messageTemplate, parameters),
          };
        }
      } else {
        console.log(
          'This is the standard message to send from',
          workspaceMember.phoneNumber,
        );
        console.log(
          'This is the standard message to send to phone:',
          whatappUpdateMessageObj.phoneNumberTo,
        );
        const sendTextMessageObj: ChatRequestBody = {
          phoneNumberFrom: workspaceMember.phoneNumber || '',
          phoneNumberTo: whatappUpdateMessageObj.phoneNumberTo,
          messages: whatappUpdateMessageObj.messages[0].content,
        };

        response = await new FacebookWhatsappChatApi(
          this.workspaceQueryService,
          this.staticGraphQLService,
        ).sendWhatsappTextMessage(sendTextMessageObj, apiToken);
      }
    } catch (error) {
      console.log('Error in runChatControlMessageSending:', error);
      throw error;
    }

    return response;
  }
}
