import {
  sendWhatsappTemplateMessageObjectType,
  SendWhatsappUtilityMessageObjectType,
} from 'twenty-shared';
import { getGreetingName, toCandidateSource } from 'twenty-shared/arx';

import { buildWhatsappTemplateTimeContext } from './whatsapp-template-context.util';
import {
  getWhatsappTemplateEntry,
  resolveTemplateParams,
  type WhatsappTemplateContext,
} from './whatsapp-template.registry';

export class WhatsappTemplateMessages {
  getTemplateMessageObj(
    sendTemplateMessageObj: sendWhatsappTemplateMessageObjectType,
  ) {
    const templateMessageObj = JSON.stringify({
      messaging_product: 'whatsapp',
      to: sendTemplateMessageObj.recipient,
      type: 'template',
      biz_opaque_callback_data: sendTemplateMessageObj.template_name,
      template: {
        name: sendTemplateMessageObj.template_name,
        language: {
          code: 'en',
        },
        components: [
          {
            type: 'body',
            parameters: [
              {
                type: 'text',
                text: getGreetingName(
                  sendTemplateMessageObj.candidateFirstName,
                ),
              },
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
    const entry = getWhatsappTemplateEntry(
      sendTemplateMessageObj.template_name,
    );

    if (!entry) {
      throw new Error(
        `Unknown template: ${sendTemplateMessageObj.template_name}`,
      );
    }

    const { dayText, meetingWeekdayDate, meetingShortDate } =
      buildWhatsappTemplateTimeContext();
    const context: WhatsappTemplateContext = {
      candidateFirstName: sendTemplateMessageObj.candidateFirstName ?? '',
      recruiterName: sendTemplateMessageObj.recruiterName ?? '',
      recruiterFirstName: sendTemplateMessageObj.recruiterFirstName ?? '',
      recruiterJobTitle: sendTemplateMessageObj.recruiterJobTitle ?? '',
      recruiterCompanyName: sendTemplateMessageObj.recruiterCompanyName ?? '',
      recruiterCompanyDescription:
        sendTemplateMessageObj.recruiterCompanyDescription ?? '',
      jobPositionName: sendTemplateMessageObj.jobPositionName ?? '',
      jobLocation: sendTemplateMessageObj.jobLocation ?? '',
      companyName: sendTemplateMessageObj.companyName ?? '',
      descriptionOneliner: sendTemplateMessageObj.descriptionOneliner ?? '',
      candidateSource: toCandidateSource(
        sendTemplateMessageObj.candidateSource,
      ),
      referrerName: sendTemplateMessageObj.referrerName ?? '',
      videoInterviewLink: sendTemplateMessageObj.videoInterviewLink ?? '',
      discussionDate: sendTemplateMessageObj.discussionDate ?? '',
      nextStep: sendTemplateMessageObj.nextStep ?? '',
      availableDate: sendTemplateMessageObj.availableDate ?? '',
      dayText,
      meetingWeekdayDate,
      meetingShortDate,
      recruiterUpdateText: '',
    };

    const parameters = resolveTemplateParams(entry, context).map((text) => ({
      type: 'text',
      text,
    }));

    return JSON.stringify({
      messaging_product: 'whatsapp',
      to: sendTemplateMessageObj.recipient,
      type: 'template',
      biz_opaque_callback_data: sendTemplateMessageObj.template_name,
      template: {
        name: sendTemplateMessageObj.template_name,
        language: { code: 'en' },
        components: [
          {
            type: 'body',
            parameters,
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
      biz_opaque_callback_data: sendTemplateMessageObj.template_name,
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
