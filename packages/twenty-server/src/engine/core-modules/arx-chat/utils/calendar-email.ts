import { Injectable } from '@nestjs/common';

import { google } from 'googleapis';

import { isChatSimulationEnabled } from 'src/engine/core-modules/arx-chat/utils/chat-simulation.util';
import { getChatSimulationRecorder } from 'src/engine/core-modules/arx-chat/utils/chat-simulation-recorder.util';
import { GoogleCalendarService } from 'src/engine/core-modules/calendar-events/google-calendar.service';
import { CalendarEventType } from 'src/engine/core-modules/calendar-events/services/calendar-data-objects-types';
import { MailerService } from 'src/engine/core-modules/gmail-sender/gmail-sender.service';
import { type GmailMessageData } from 'src/engine/core-modules/gmail-sender/services/gmail-sender-objects-types';
import { GoogleConnectedAccountAuthService } from 'src/engine/core-modules/google-auth/google-connected-account-auth.service';
import { getAttachmentData } from 'src/modules/messaging/message-import-manager/drivers/gmail/utils/get-attachment-data.util';

@Injectable()
export class CalendarEmailService {
  constructor(
    private readonly googleCalendarService: GoogleCalendarService,
    private readonly googleConnectedAccountAuthService: GoogleConnectedAccountAuthService,
  ) {}

  // Throws when the email did not go out, so nobody is told that it did
  async sendEmail(email: GmailMessageData, apiToken: string): Promise<void> {
    if (isChatSimulationEnabled()) {
      await getChatSimulationRecorder()?.recordEmail({
        token: apiToken,
        from: email.sendEmailFrom,
        to: email.sendEmailTo,
        subject: email.subject,
        body: email.message,
        attachments: email.attachments?.map(({ filename }) => filename),
      });

      return;
    }

    await new MailerService(
      this.googleConnectedAccountAuthService,
    ).sendMailsWithAttachments(
      await this.getMailbox(email.sendEmailFrom, apiToken),
      email,
    );
  }

  // The files in the latest email with attachments from this sender.
  // shortcut: Gmail only, add Outlook when a recruiter connects one
  async getLatestFilesFromSender(
    { mailbox, sender }: { mailbox: string; sender: string },
    apiToken: string,
  ): Promise<{ name: string; buffer: Buffer }[]> {
    const gmail = google.gmail({
      version: 'v1',
      auth: await this.getMailbox(mailbox, apiToken),
    });
    const { data: list } = await gmail.users.messages.list({
      userId: 'me',
      q: `from:${sender} has:attachment`,
      maxResults: 1,
    });
    const messageId = list.messages?.[0]?.id;

    if (!messageId) {
      return [];
    }

    const { data: message } = await gmail.users.messages.get({
      userId: 'me',
      id: messageId,
    });

    return Promise.all(
      getAttachmentData(message).map(async ({ id, filename }) => {
        const { data } = await gmail.users.messages.attachments.get({
          userId: 'me',
          messageId,
          id,
        });

        return {
          name: filename,
          buffer: Buffer.from(data.data ?? '', 'base64url'),
        };
      }),
    );
  }

  private async getMailbox(address: string, apiToken: string) {
    const mailbox =
      await this.googleConnectedAccountAuthService.loadGoogleOAuth2ClientFromToken(
        apiToken,
        address,
      );

    if (!mailbox) {
      throw new Error(`No Google mailbox is connected for ${address}`);
    }

    return mailbox;
  }

  async createNewCalendarEvent(
    calendarEventData: CalendarEventType,
    apiToken: string,
  ) {
    if (isChatSimulationEnabled()) {
      await getChatSimulationRecorder()?.recordCalendar({
        token: apiToken,
        summary: calendarEventData.summary,
        start: calendarEventData.start?.dateTime,
        end: calendarEventData.end?.dateTime,
        timeZone: calendarEventData.start?.timeZone,
        attendees: (calendarEventData.attendees ?? [])
          .map((attendee) => attendee.email)
          .filter(Boolean),
        location: calendarEventData.location,
        description: calendarEventData.description,
      });

      return {
        status: 'success',
        simulated: true,
        ...(calendarEventData.typeOfMeeting === 'Virtual'
          ? { event: { hangoutLink: 'https://meet.google.com/mock-outreach' } }
          : {}),
      };
    }

    try {
      const auth = await this.googleCalendarService.authorize(apiToken);
      return await this.googleCalendarService.createEvent(
        auth,
        calendarEventData,
      );
    } catch (error) {
      console.error('Error creating calendar event: ', error);
      throw error;
    }
  }

  async getCalendarEvents(
    params: { timeMin?: string; timeMax?: string },
    apiToken: string,
  ) {
    try {
      const auth = await this.googleCalendarService.authorize(apiToken);
      const events = await this.googleCalendarService.listEvents(
        auth,
        params?.timeMin,
        params?.timeMax,
      );

      return {
        status: 'success',
        data: events,
      };
    } catch (error) {
      console.error('Error fetching calendar events: ', error);
      throw error;
    }
  }
}
