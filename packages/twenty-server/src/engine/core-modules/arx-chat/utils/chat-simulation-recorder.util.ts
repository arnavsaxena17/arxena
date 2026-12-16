// Registry for the lab's mock email/calendar recorder. SendEmailFunctionality
// and CalendarEmailService are built with `new` outside Nest DI, so they reach
// the recorder through this module-level registry, the same way the candidate
// lane tools reach CandidateLaneService.
export type SimulatedEmailRecord = {
  token: string;
  workspaceId?: string | null;
  from?: string | null;
  to: string;
  subject: string;
  body: string;
  attachments?: string[];
};

export type SimulatedCalendarRecord = {
  token: string;
  workspaceId?: string | null;
  summary: string;
  start: string;
  end: string;
  timeZone?: string | null;
  attendees: string[];
  location?: string | null;
  description?: string | null;
};

export type ChatSimulationRecorder = {
  recordEmail(input: SimulatedEmailRecord): Promise<void>;
  recordCalendar(input: SimulatedCalendarRecord): Promise<void>;
};

let registeredRecorder: ChatSimulationRecorder | null = null;

export const registerChatSimulationRecorder = (
  recorder: ChatSimulationRecorder | null,
): void => {
  registeredRecorder = recorder;
};

export const getChatSimulationRecorder = (): ChatSimulationRecorder | null =>
  registeredRecorder;
