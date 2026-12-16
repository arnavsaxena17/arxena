import { CandidateNode, Project } from 'twenty-shared';

import { isChatSimulationEnabled } from 'src/engine/core-modules/arx-chat/utils/chat-simulation.util';
import { getChatSimulationRecorder } from 'src/engine/core-modules/arx-chat/utils/chat-simulation-recorder.util';
import { GmailSender } from 'src/engine/core-modules/gmail-sender/gmail-sender';
import { MailerService } from 'src/engine/core-modules/gmail-sender/gmail-sender.service';
import { GmailMessageData } from 'src/engine/core-modules/gmail-sender/services/gmail-sender-objects-types';

export class SendEmailFunctionality {
  private async recordSimulatedEmail(
    gmailMessageData: GmailMessageData,
    twenty_token: string,
  ): Promise<{ status: string; simulated: true }> {
    await getChatSimulationRecorder()?.recordEmail({
      token: twenty_token,
      from: gmailMessageData.sendEmailFrom,
      to: gmailMessageData.sendEmailTo,
      subject: gmailMessageData.subject,
      body: gmailMessageData.message,
      attachments: gmailMessageData.attachments?.map(
        (attachment) => attachment.filename,
      ),
    });

    return { status: 'Email sent successfully', simulated: true };
  }

  async sendEmailFunction(
    gmailMessageData: GmailMessageData,
    twenty_token: string,
  ) {
    if (isChatSimulationEnabled()) {
      return this.recordSimulatedEmail(gmailMessageData, twenty_token);
    }

    // Create a new calendar event
    const mailerService = new MailerService();
    const gmailSender = new GmailSender(mailerService);
    const response = await gmailSender
      .sendEmailOfController(gmailMessageData, twenty_token)
      .catch(console.error);

    console.log('Response from sendEmailFunction', response);

    return response;
  }

  async sendEmailWithAttachmentFunction(
    gmailMessageData: GmailMessageData,
    twenty_token: string,
  ) {
    if (isChatSimulationEnabled()) {
      return this.recordSimulatedEmail(gmailMessageData, twenty_token);
    }

    const mailerService = new MailerService();
    const gmailSender = new GmailSender(mailerService);
    const response = await gmailSender
      .sendEmailWithAttachmentsController(gmailMessageData, twenty_token)
      .catch(console.error);

    return response;
  }

  async saveDraftEmailWithAttachmentsFunction(
    gmailMessageData: GmailMessageData,
    twenty_token: string,
  ) {
    const mailerService = new MailerService();
    const gmailSender = new GmailSender(mailerService);
    const response = await gmailSender
      .saveDraftEmailWithAttachmentsController(gmailMessageData, twenty_token)
      .catch(console.error);

    return response;
  }
}

export class EmailTemplates {
  async getInterviewInvitationTemplate(
    candidate: CandidateNode,
    candidateJob: Project,
    interviewLink: string,
  ) {
    console.log('Goign to try and create template');
    const jobName = candidate?.project?.name;
    const companyName = candidate?.project?.company?.name;

    const template = `
      <div>
        <p>Dear ${candidate?.name},</p>
        
        <p>We have reviewed your profile and would like to invite you for a video interview for the position of <b>${jobName}</b> at <b>${companyName}</b>.</p>

        <p><strong>Interview Details:</strong></p>
        <p>Interview Link: ${process.env.FRONT_BASE_URL + interviewLink}</p>
        <p>Note: Link expires in 48 hours</p>
        
        <p><strong>Instructions:</strong></p>
        <ol>
          <li>Complete the interview within 48 hours of receiving this email</li>
          <li>You will be presented with 3 timed questions</li>
          <li>Record your response to each question (4-minute limit per response)</li>
          <li>Ensure you have:
            <ul>
              <li>A quiet environment</li>
              <li>Good lighting</li>
              <li>Stable internet connection</li>
              <li>Desktop computer/Laptop (preferred)</li>
            </ul>
          </li>
        </ol>
  
        <p>Best regards,<br>
        Arnav Saxena<br>
        Director, Arxena</p>
      </div>
    `;

    return template;
  }
}
