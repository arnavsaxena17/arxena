import {
  sendWhatsappTemplateMessageObjectType,
  SendWhatsappUtilityMessageObjectType,
} from 'twenty-shared';
import { resolveCandidateSourceLabel } from 'twenty-shared/arx';

import { buildWhatsappTemplateTimeContext } from './whatsapp-template-context.util';

export class WhatsappTemplateMessages {
  getTemplateMessageObj(
    sendTemplateMessageObj: sendWhatsappTemplateMessageObjectType,
  ) {
    const templateMessageObj = JSON.stringify({
      messaging_product: 'whatsapp',
      to: sendTemplateMessageObj.recipient,
      type: 'template',
      template: {
        name: sendTemplateMessageObj.template_name,
        language: {
          code: 'en',
        },
        components: [
          {
            type: 'body',
            parameters: [
              { type: 'text', text: sendTemplateMessageObj.candidateFirstName },
              { type: 'text', text: sendTemplateMessageObj.recruiterName },
              { type: 'text', text: sendTemplateMessageObj.recruiterJobTitle },
              {
                type: 'text',
                text: sendTemplateMessageObj.recruiterCompanyName,
              },
              {
                type: 'text',
                text: sendTemplateMessageObj.recruiterCompanyDescription,
              },
              { type: 'text', text: sendTemplateMessageObj.jobPositionName },
              { type: 'text', text: sendTemplateMessageObj.jobLocation },
            ],
          },
        ],
      },
    });

    // console.log("This is the template message object created:", templateMessageObj)
    return templateMessageObj;
  }

  getUpdatedUtilityMessageObj(
    sendTemplateMessageObj: SendWhatsappUtilityMessageObjectType,
  ) {
    const { dayText, meetingWeekdayDate, meetingShortDate } =
      buildWhatsappTemplateTimeContext();
    const hiringSource =
      resolveCandidateSourceLabel(sendTemplateMessageObj.candidateSource) || ' ';
    const text = (value: string | undefined | null, fallback = ' ') =>
      value && value.trim().length > 0 ? value : fallback;
    const withArticle = (value: string | undefined | null) =>
      value && value.trim().length > 0 ? `a ${value.trim()}` : ' ';

    const parametersFor = (values: string[]) =>
      values.map((value) => ({ type: 'text', text: text(value) }));

    let parameters: string[];

    switch (sendTemplateMessageObj.template_name) {
      case 'application03_any_source_passive_chat_any':
        parameters = [
          text(sendTemplateMessageObj.candidateFirstName),
          text(sendTemplateMessageObj.recruiterName),
          text(sendTemplateMessageObj.recruiterJobTitle),
          text(sendTemplateMessageObj.recruiterCompanyName),
          text(sendTemplateMessageObj.recruiterCompanyDescription),
          withArticle(sendTemplateMessageObj.jobPositionName),
          text(sendTemplateMessageObj.companyName),
          text(sendTemplateMessageObj.jobLocation),
          hiringSource,
          text(dayText),
        ];
        break;

      case 'application_any_source_passive_chat_any_company':
        parameters = [
          text(sendTemplateMessageObj.candidateFirstName),
          text(sendTemplateMessageObj.recruiterName),
          text(sendTemplateMessageObj.recruiterJobTitle),
          text(sendTemplateMessageObj.recruiterCompanyName),
          text(sendTemplateMessageObj.recruiterCompanyDescription),
          text(sendTemplateMessageObj.jobPositionName),
          text(sendTemplateMessageObj.companyName),
          text(sendTemplateMessageObj.jobLocation),
          hiringSource,
          text(dayText),
        ];
        break;

      case 'application03_chat_tomorrow':
      case 'application03_linkedin_chat_tomorrow':
      case 'application03_naukri_passive_chat_tomorrow':
        parameters = [
          text(sendTemplateMessageObj.candidateFirstName),
          text(sendTemplateMessageObj.recruiterName),
          text(sendTemplateMessageObj.recruiterJobTitle),
          text(sendTemplateMessageObj.recruiterCompanyName),
          text(sendTemplateMessageObj.recruiterCompanyDescription),
          text(sendTemplateMessageObj.jobPositionName),
          text(sendTemplateMessageObj.companyName),
          text(sendTemplateMessageObj.jobLocation),
        ];
        break;

      case 'startchat':
        parameters = [
          text(sendTemplateMessageObj.candidateFirstName),
          text(sendTemplateMessageObj.recruiterName),
          text(sendTemplateMessageObj.recruiterJobTitle),
          text(sendTemplateMessageObj.recruiterCompanyName),
          text(sendTemplateMessageObj.recruiterCompanyDescription),
          hiringSource,
          text(sendTemplateMessageObj.jobPositionName),
          text(sendTemplateMessageObj.companyName),
          text(sendTemplateMessageObj.jobLocation),
        ];
        break;

      case 'generic_all_fields':
        parameters = [
          text(sendTemplateMessageObj.candidateFirstName),
          text(sendTemplateMessageObj.recruiterName),
          text(sendTemplateMessageObj.recruiterJobTitle),
          text(sendTemplateMessageObj.recruiterCompanyName),
          text(sendTemplateMessageObj.recruiterCompanyDescription),
          withArticle(sendTemplateMessageObj.jobPositionName),
          text(sendTemplateMessageObj.companyName),
          text(sendTemplateMessageObj.jobLocation),
          hiringSource,
          text(dayText),
          'got your resume previously',
        ];
        break;

      case 'share_video_interview_link_without_button':
        parameters = [
          text(sendTemplateMessageObj.candidateFirstName),
          '15 minute',
          text(sendTemplateMessageObj.videoInterviewLink),
          'out time',
          'our 3-4',
          '48 hours',
          'record',
        ];
        break;

      case 'share_video_interview_link_direct':
        parameters = [
          text(sendTemplateMessageObj.candidateFirstName),
          '15 minute',
          text(sendTemplateMessageObj.videoInterviewLink),
          '15-20 minutes',
          '3-4',
        ];
        break;

      case 'walkin_meeting_scheduling':
        parameters = [
          text(sendTemplateMessageObj.candidateFirstName),
          '11AM',
          text(meetingWeekdayDate),
          text(sendTemplateMessageObj.jobLocation, 'Kharadi, Pune'),
          text(meetingShortDate),
        ];
        break;

      case 'in_person_meeting_scheduling':
        parameters = [
          text(sendTemplateMessageObj.candidateFirstName),
          '3PM',
          text(sendTemplateMessageObj.jobLocation, 'Worli, Mumbai'),
          text(meetingShortDate),
        ];
        break;

      case 'client_interview_scheduling':
        parameters = [
          text(sendTemplateMessageObj.candidateFirstName),
          text(sendTemplateMessageObj.availableDate),
          text(sendTemplateMessageObj.nextStep),
        ];
        break;

      case 'follow_up_interview_scheduling':
        parameters = [];
        break;

      case 'check_interest':
        parameters = [text(sendTemplateMessageObj.candidateFirstName)];
        break;

      case 'check_interest_in_role':
        parameters = [
          text(sendTemplateMessageObj.candidateFirstName),
          text(sendTemplateMessageObj.companyName),
        ];
        break;

      case 'check_timeframe':
        parameters = [
          text(sendTemplateMessageObj.candidateFirstName),
          text(sendTemplateMessageObj.nextStep),
          text(sendTemplateMessageObj.availableDate),
        ];
        break;

      case 'ask_references':
      case 'ask_references_interested_candidate':
        parameters = [
          text(sendTemplateMessageObj.candidateFirstName),
          text(sendTemplateMessageObj.jobPositionName),
          text(sendTemplateMessageObj.companyName),
        ];
        break;

      case 'thank_candidate_application':
        parameters = [
          text(sendTemplateMessageObj.candidateFirstName),
          text(sendTemplateMessageObj.jobPositionName),
          text(sendTemplateMessageObj.companyName),
        ];
        break;

      default:
        throw new Error(
          `Unknown template: ${sendTemplateMessageObj.template_name}`,
        );
    }

    return JSON.stringify({
      messaging_product: 'whatsapp',
      to: sendTemplateMessageObj.recipient,
      type: 'template',
      template: {
        name: sendTemplateMessageObj.template_name,
        language: { code: 'en' },
        components: [
          {
            type: 'body',
            parameters: parametersFor(parameters),
          },
        ],
      },
    });
  }

  getUtilityMessageObj(
    sendTemplateMessageObj: SendWhatsappUtilityMessageObjectType,
  ) {
    const templateMessageObj = JSON.stringify({
      messaging_product: 'whatsapp',
      to: sendTemplateMessageObj.recipient,
      type: 'template',
      template: {
        name: sendTemplateMessageObj.template_name,
        language: { code: 'en' },
        components: [
          {
            type: 'body',
            parameters: [
              {
                type: 'text',
                text: sendTemplateMessageObj.candidateFirstName,
              },
              {
                type: 'text',
                text: sendTemplateMessageObj.recruiterName,
              },
              {
                type: 'text',
                text: sendTemplateMessageObj.recruiterJobTitle,
              },
              {
                type: 'text',
                text: sendTemplateMessageObj.recruiterCompanyName,
              },
              {
                type: 'text',
                text: sendTemplateMessageObj.recruiterCompanyDescription,
              },
              // {
              //   type: 'text',
              //   text: sendTemplateMessageObj.jobCode,
              // },
              {
                type: 'text',
                text: sendTemplateMessageObj.jobPositionName,
              },
              {
                type: 'text',
                text: sendTemplateMessageObj.descriptionOneliner,
              },
              {
                type: 'text',
                text: sendTemplateMessageObj.jobLocation,
              },
            ],
          },
        ],
      },
    });

    return templateMessageObj;
  }
}
