import { Injectable } from '@nestjs/common';

import { isChatSimulationEnabled } from 'src/engine/core-modules/arx-chat/utils/chat-simulation.util';
import { getChatSimulationRecorder } from 'src/engine/core-modules/arx-chat/utils/chat-simulation-recorder.util';
import { GoogleCalendarService } from 'src/engine/core-modules/calendar-events/google-calendar.service';
import { CalendarEventType } from 'src/engine/core-modules/calendar-events/services/calendar-data-objects-types';

@Injectable()
export class CalendarEmailService {
  constructor(
    private readonly googleCalendarService: GoogleCalendarService,
  ) {}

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

      return { status: 'success', simulated: true };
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
