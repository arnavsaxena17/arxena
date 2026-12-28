import { ChatCompletionTool } from 'openai/resources';
import {
  allStatusesArray,
  CandidateNode,
  ChatControlsObjType,
  Project,
  workspaceMemberDisplayName,
  workspaceMemberEmail,
} from 'twenty-shared';
import {
  getCandidateConversationStatusDefinition,
  isCandidateConversationStatus,
} from 'twenty-shared/arx';
import { z } from 'zod';

import { FilterCandidates } from 'src/engine/core-modules/arx-chat/services/candidate-engagement/filter-candidates';
import { VideoInterviewChatProcesses } from 'src/engine/core-modules/arx-chat/services/candidate-engagement/start-video-interview-chat-processes';
import { WorkspaceMemberArxService } from 'src/engine/core-modules/arx-chat/services/workspace-member-arx.service';
import { WorkspaceMemberUnipileService } from 'src/engine/core-modules/arx-chat/services/workspace-member-unipile.service';
import { CalendarEmailService } from 'src/engine/core-modules/arx-chat/utils/calendar-email';
import {
  EmailTemplates,
  SendEmailFunctionality,
} from 'src/engine/core-modules/arx-chat/utils/send-gmail';
import { CalendarEventType } from 'src/engine/core-modules/calendar-events/services/calendar-data-objects-types';
import { GmailMessageData } from 'src/engine/core-modules/gmail-sender/services/gmail-sender-objects-types';
import { getCandidateLane } from 'src/engine/core-modules/recruiter-agent/utils/candidate-lane-registry.util';
import { formatInterviewSlot } from 'src/engine/core-modules/recruiter-agent/utils/format-interview-slot.util';
import {
  type ReminderTimeInput,
  resolveReminderTime,
} from 'src/engine/core-modules/recruiter-agent/utils/reminder-time.util';
import { WorkspaceQueryService } from 'src/engine/core-modules/workspace-modifications/workspace-modifications.service';

import { LANE_TOOL_DEFINITIONS } from 'src/engine/core-modules/arx-chat/services/llm-agents/lane-tool-definitions';
import { StaticGraphQLService } from 'src/engine/core-modules/graphql/static-graphql.service';
import { ToolCallsProcessing } from './tool-calls-processing';

export class ToolCallingAgents {
  constructor(
    private readonly workspaceQueryService: WorkspaceQueryService,
    private readonly staticGraphQLService: StaticGraphQLService,
    private readonly workspaceMemberUnipileService?: WorkspaceMemberUnipileService,
    private readonly calendarEmailService?: CalendarEmailService,
  ) {}
  currentConversationStage = z.object({
    stageOfTheConversation: z.enum(allStatusesArray),
  });

  getAvailableFunctions(candidateJob: Project, apiToken: string) {
    return {
      get_job_status: (
        _inputs: unknown,
        candidate: CandidateNode,
        _candidateJob: Project,
        _chatControl: ChatControlsObjType,
        apiToken: string,
      ) => this.getJobStatus(candidate, apiToken),

      set_conversation_status: (
        inputs: { status?: string; reason?: string },
        candidate: CandidateNode,
        _candidateJob: Project,
        _chatControl: ChatControlsObjType,
        apiToken: string,
      ) => this.setConversationStatus(inputs, candidate, apiToken),

      share_jd: (
        inputs: any,
        candidate: CandidateNode,
        candidateJob: Project,
        chatControl: ChatControlsObjType,
        apiToken: string,
      ) => this.shareJD(inputs, candidate, candidateJob, chatControl, apiToken),

      send_document: (
        inputs: { attachmentId?: string; name?: string; caption?: string },
        candidate: CandidateNode,
        candidateJob: Project,
        chatControl: ChatControlsObjType,
        apiToken: string,
      ) =>
        this.sendDocument(
          inputs,
          candidate,
          candidateJob,
          chatControl,
          apiToken,
        ),

      save_answer: (
        inputs: { question?: string; answer?: string },
        candidate: CandidateNode,
        _candidateJob: Project,
        _chatControl: ChatControlsObjType,
        apiToken: string,
      ) => this.saveAnswer(inputs, candidate, apiToken),

      schedule_meeting: (
        inputs: any,
        candidate: CandidateNode,
        candidateJob: Project,
        chatControl: ChatControlsObjType,
        apiToken: string,
      ) => this.scheduleMeeting(inputs, candidate, candidateJob, apiToken),

      send_email: (
        inputs: any,
        candidate: CandidateNode,
        candidateJob: Project,
        chatControl: ChatControlsObjType,
        apiToken: string,
      ) => this.sendEmail(inputs, candidate, candidateJob, apiToken),

      share_interview_link: (
        inputs: any,
        candidate: CandidateNode,
        candidateJob: Project,
        chatControl: ChatControlsObjType,
        apiToken: string,
      ) => this.shareInterviewLink(inputs, candidate, candidateJob, apiToken),

      escalate_to_recruiter: (
        inputs: { question?: string },
        candidate: CandidateNode,
        candidateJob: Project,
        chatControl: ChatControlsObjType,
        apiToken: string,
      ) => this.escalateToRecruiter(inputs, candidate, apiToken),

      set_reminder: (
        inputs: ReminderTimeInput & {
          note?: string;
          reminderId?: string;
          isDone?: boolean;
        },
        candidate: CandidateNode,
        candidateJob: Project,
        chatControl: ChatControlsObjType,
        apiToken: string,
      ) => this.setReminder(inputs, candidate, apiToken),
    };
  }

  // The chat that spoke to the candidate says where things stand; nothing
  // rereads the transcript to second-guess it
  async setConversationStatus(
    inputs: { status?: string; reason?: string },
    candidate: CandidateNode,
    apiToken: string,
  ): Promise<string> {
    const status = inputs?.status;
    const reason = inputs?.reason?.trim();
    const candidateLane = getCandidateLane();

    if (!isCandidateConversationStatus(status)) {
      return `"${status}" is not a status. Use one from the list.`;
    }

    const definition = getCandidateConversationStatusDefinition(status);

    if (definition?.isTerminal && !reason) {
      return 'Not saved: a status that ends the conversation needs the reason.';
    }

    const workspaceId =
      await this.workspaceQueryService.getWorkspaceIdFromToken(apiToken);

    if (!candidateLane || !candidate?.id || !workspaceId) {
      return 'Could not save the status. Carry on with the conversation.';
    }

    await candidateLane.setConversationStatus({
      workspaceId,
      candidateIds: [candidate.id],
      status,
      rejectionReason: reason ?? null,
      source: 'candidate_chat',
    });

    // The model once read "saved" as "sent" and ended the turn in silence
    return status === 'CANDIDATE_OPTED_OUT' || status === 'WRONG_CONTACT'
      ? `Saved: ${definition?.label ?? status}. Send nothing more.`
      : `Saved: ${definition?.label ?? status}. This is a note for the recruiter; the candidate sees nothing until you write your reply.`;
  }

  // A durable wake-up of this same chat, not a paused turn. The candidate model
  // can defer its follow-up without the main agent having to schedule it.
  async setReminder(
    inputs: ReminderTimeInput & {
      note?: string;
      reminderId?: string;
      isDone?: boolean;
    },
    candidate: CandidateNode,
    apiToken: string,
  ): Promise<string> {
    const note = inputs?.note?.trim();
    const reminderId = inputs?.reminderId;
    const candidateLane = getCandidateLane();
    const workspaceId =
      await this.workspaceQueryService.getWorkspaceIdFromToken(apiToken);

    if (!candidateLane || !candidate?.id || !workspaceId) {
      return 'Could not set the reminder. Reply to the candidate now instead.';
    }

    const target = { workspaceId, candidateId: candidate.id };

    if (inputs?.isDone) {
      return reminderId &&
        (await candidateLane.changeWakeUp({ ...target, reminderId }))
        ? 'Follow-up closed.'
        : 'No such follow-up is pending.';
    }

    if (!note && !reminderId) {
      return 'Reminder not set: it needs a note.';
    }

    const time = resolveReminderTime(inputs);

    if ('error' in time) {
      return `Reminder not set: ${time.error}`;
    }

    if (reminderId) {
      return (await candidateLane.changeWakeUp({
        ...target,
        reminderId,
        at: time.at,
        note,
      }))
        ? `Follow-up moved to ${time.at.toISOString()}.`
        : 'No such follow-up is pending.';
    }

    await candidateLane.scheduleWakeUp({
      ...target,
      kind: 'chat_follow_up',
      at: time.at,
      note,
    });

    return `Reminder set for ${time.at.toISOString()}; you will be woken to do it. This sent nothing to the candidate. Write your message to them now, including the opening message if they have not had one. Reply with "#DONTRESPOND#" only if they need nothing from you now.`;
  }

  async shareInterviewLink(
    inputs: any,
    candidate: CandidateNode,
    candidateJob: Project,
    twenty_token: string,
  ) {
    // The link used to be created by the video stage's preProcessing hook, so
    // the tool could only be called from that stage. It now creates the
    // interview itself when the candidate has none, which is what makes the
    // video interview a tool call rather than a stage.
    const videoInterviewUrl =
      candidate?.videoInterview?.edges?.[0]?.node?.interviewLink
        ?.primaryLinkUrl ??
      (await this.ensureVideoInterviewLink(candidate, twenty_token));

    const companyName = candidate?.project?.company?.name;

    if (!videoInterviewUrl) {
      throw new Error('Video interview URL is undefined');
    }
    const videoInterviewInviteTemplate =
      await new EmailTemplates().getInterviewInvitationTemplate(
        candidate,
        candidateJob,
        videoInterviewUrl,
      );
    const workspaceMember = await new WorkspaceMemberArxService(
      this.staticGraphQLService,
    ).getByProject(candidateJob, twenty_token);
    if (!workspaceMember) {
      throw new Error('Workspace member not found for job');
    }

    console.log(
      'workspaceMemberEmail(workspaceMember):',
      workspaceMemberEmail(workspaceMember),
    );
    const emailData: GmailMessageData = {
      sendEmailNameFrom: workspaceMemberDisplayName(workspaceMember),
      sendEmailFrom: workspaceMemberEmail(workspaceMember)!,
      sendEmailTo: candidate?.people?.emails?.primaryEmail,
      subject: 'Video Interview - ' + candidate?.name + '<>' + companyName,
      message: videoInterviewInviteTemplate,
    };

    console.log(
      'This is the email Data from createVideo Interview Send To Candidate:',
      emailData,
    );
    const sendVideoInterviewLinkResponse =
      await new SendEmailFunctionality().sendEmailFunction(
        emailData,
        twenty_token,
      );

    console.log(
      'sendVideoInterviewLinkResponse:',
      sendVideoInterviewLinkResponse,
    );

    const candidateLane = getCandidateLane();
    const workspaceId = candidateLane
      ? await this.workspaceQueryService.getWorkspaceIdFromToken(twenty_token)
      : null;

    if (candidateLane && workspaceId && candidate?.id) {
      await candidateLane.setConversationStatus({
        workspaceId,
        candidateIds: [candidate.id],
        status: 'INTERVIEW',
        rejectionReason: 'Video interview link sent.',
        source: 'candidate_chat',
      });
    }

    return 'Interview link shared successfully.';
  }

  // Creates the video interview record and its link when the candidate has
  // none, so share_interview_link works from any stage
  private async ensureVideoInterviewLink(
    candidate: CandidateNode,
    apiToken: string,
  ): Promise<string | null> {
    if (!candidate?.id) {
      return null;
    }

    try {
      await new VideoInterviewChatProcesses(
        this.workspaceQueryService,
        this.staticGraphQLService,
      ).createVideoInterviewLinksForCandidate(candidate.id, apiToken);

      const refreshed = await new FilterCandidates(
        this.workspaceQueryService,
        this.staticGraphQLService,
      ).fetchCandidateByCandidateId(candidate.id, apiToken);

      return (
        refreshed?.videoInterview?.edges?.[0]?.node?.interviewLink
          ?.primaryLinkUrl ?? null
      );
    } catch (error) {
      console.log('Could not create the video interview link:', error);

      return null;
    }
  }

  async sendEmail(
    inputs: any,
    candidate: CandidateNode,
    candidateJob: Project,
    apiToken: string,
  ) {
    const workspaceMember = await new WorkspaceMemberArxService(
      this.staticGraphQLService,
    ).getByProject(candidateJob, apiToken);
    if (!workspaceMember) {
      throw new Error('Workspace member not found for job');
    }

    const emailData: GmailMessageData = {
      sendEmailNameFrom: workspaceMemberDisplayName(workspaceMember),
      sendEmailFrom: workspaceMemberEmail(workspaceMember)!,
      sendEmailTo: candidate?.people?.emails?.primaryEmail,
      subject: inputs?.subject || 'Email from the recruiter',
      message: inputs?.message || '',
    };

    await new SendEmailFunctionality().sendEmailFunction(emailData, apiToken);

    return 'Email sent successfully.';
  }

  async shareJD(
    inputs: any,
    candidate: CandidateNode,
    candidateJob: Project,
    chatControl: ChatControlsObjType,
    apiToken: string,
  ) {
    try {
      console.log('Function Called: inputs', inputs);
      console.log('Function Called: candidate', candidate);
      console.log('Function Called: candidateJob', candidateJob);
      console.log('Function Called: chatControl', chatControl);
      console.log('Function Called: apiToken', apiToken);
      const result = await new ToolCallsProcessing(
        this.workspaceQueryService,
        this.staticGraphQLService,
        this.workspaceMemberUnipileService,
      ).shareJDtoCandidate(candidate, candidateJob, chatControl, apiToken);
      console.log(
        'Function Called:  candidateProfileDataNodeObj:any',
        candidate,
      );

      return result;
    } catch (error) {
      console.log('Error in shareJD:', error);

      return 'Could not share the JD. Tell the recruiter it failed.';
    }
  }

  async sendDocument(
    inputs: { attachmentId?: string; name?: string; caption?: string },
    candidate: CandidateNode,
    candidateJob: Project,
    chatControl: ChatControlsObjType,
    apiToken: string,
  ) {
    try {
      return await new ToolCallsProcessing(
        this.workspaceQueryService,
        this.staticGraphQLService,
        this.workspaceMemberUnipileService,
      ).sendDocumentToCandidate(
        inputs,
        candidate,
        candidateJob,
        chatControl,
        apiToken,
      );
    } catch (error) {
      console.log('Error in sendDocument:', error);

      return 'Could not send the document. Tell the recruiter it failed.';
    }
  }

  async saveAnswer(
    inputs: { question?: string; answer?: string },
    candidate: CandidateNode,
    apiToken: string,
  ): Promise<string> {
    const candidateLane = getCandidateLane();
    const question = inputs?.question?.trim();
    const answer = inputs?.answer?.trim();

    if (!question || !answer) {
      return 'Not saved: give both the question and the answer.';
    }

    const workspaceId =
      await this.workspaceQueryService.getWorkspaceIdFromToken(apiToken);
    const saved =
      candidateLane && candidate?.id && workspaceId
        ? await candidateLane.saveScreeningAnswer({
            workspaceId,
            candidateId: candidate.id,
            question,
            answer,
          })
        : null;

    if (!saved) {
      return 'The answer could not be saved. Carry on with the conversation.';
    }

    return saved.openQuestions.length > 0
      ? `Saved. Still to find out: ${saved.openQuestions.join(' | ')}`
      : 'Saved. Nothing is left to find out.';
  }

  async scheduleMeeting(
    inputs: any,
    candidate: CandidateNode,
    candidateJob: Project,
    apiToken: string,
  ) {
    console.log('Function Called:  candidateProfileDataNodeObj:any', candidate);
    const gptInputs = inputs?.inputs;

    console.log('GPT Inputs:any', gptInputs);

    console.log('Function Called: scheduleMeeting');

    // An event with no attendees is silently created and nobody is invited,
    // so refuse to book until the candidate has an email on file
    const candidateEmail = candidate?.people?.emails?.primaryEmail?.trim();

    if (!candidateEmail) {
      return 'Could not schedule the meeting: the candidate has no email address on file. Ask the recruiter to add one.';
    }

    // A template literal is always truthy, so the old summary chain never fell
    // back to the model's summary; build it from the parts that exist instead
    const summary =
      [candidate?.name, candidate?.project?.company?.name]
        .filter(Boolean)
        .join(' & ') ||
      gptInputs?.summary?.trim() ||
      'Meeting with the candidate';

    const typeOfMeeting = gptInputs?.typeOfMeeting?.trim() || 'Virtual';

    // An in-person meeting with no location leaves the candidate nowhere to go
    const location = gptInputs?.location?.trim();

    if (typeOfMeeting.toLowerCase() === 'in-person' && !location) {
      return 'Could not schedule the meeting: an in-person meeting needs a location. Ask the recruiter for the address.';
    }

    const calendarEventObj: CalendarEventType = {
      summary,
      typeOfMeeting,
      location: location || 'Virtual',
      description:
        gptInputs?.description ||
        'This meeting is scheduled to discuss the candidate and the job.',
      start: {
        dateTime: gptInputs?.startDateTime,
        timeZone: gptInputs?.timeZone,
      },
      end: { dateTime: gptInputs?.endDateTime, timeZone: gptInputs?.timeZone },
      attendees: [
        {
          email: candidateEmail,
          responseStatus: 'needsAction' as const,
        },
      ],
      reminders: {
        useDefault: false,
        overrides: [
          { method: 'email', minutes: 24 * 60 },
          { method: 'popup', minutes: 10 },
        ],
      },
    };

    // D6: only an offered, still-free slot can be booked
    const slotCheck = await this.bookInterviewSlot(
      candidate,
      gptInputs?.startDateTime,
      apiToken,
    );

    if (slotCheck) {
      return slotCheck;
    }

    if (!this.calendarEmailService) {
      throw new Error(
        'CalendarEmailService is not available for schedule_meeting',
      );
    }

    await this.calendarEmailService.createNewCalendarEvent(
      calendarEventObj,
      apiToken,
    );

    await this.scheduleReminderNotifications(
      candidate,
      gptInputs?.startDateTime,
      gptInputs?.endDateTime,
      apiToken,
      gptInputs?.timeZone,
    );

    return 'scheduleMeeting the candidate meeting.';
  }

  // Returns a message for the model when the slot cannot be booked, null when
  // it is booked or no slot round was set up for this candidate
  private async bookInterviewSlot(
    candidate: CandidateNode,
    startDateTime: string | undefined,
    apiToken: string,
  ): Promise<string | null> {
    const candidateLane = getCandidateLane();

    if (!candidateLane || !candidate?.id || !startDateTime) {
      return null;
    }

    const workspaceId =
      await this.workspaceQueryService.getWorkspaceIdFromToken(apiToken);

    if (!workspaceId) {
      return null;
    }

    const booking = await candidateLane.bookInterviewSlot({
      workspaceId,
      candidateId: candidate.id,
      start: startDateTime,
    });

    if (booking.booked) {
      return null;
    }

    const freeSlots = booking.freeSlots.map(formatInterviewSlot).join('; ');

    return `Not booked: ${booking.reason}. ${freeSlots ? `Offer one of these free slots instead: ${freeSlots}.` : 'No offered slots are free; tell the candidate the recruiter will share new times.'}`;
  }

  // The candidate comes from the chat, never from the model, so nobody can ask
  // about someone else
  async getJobStatus(
    candidate: CandidateNode,
    apiToken: string,
  ): Promise<string> {
    const workspaceId =
      await this.workspaceQueryService.getWorkspaceIdFromToken(apiToken);
    const status =
      workspaceId && candidate?.id
        ? await getCandidateLane()?.getJobStatus({
            workspaceId,
            candidateId: candidate.id,
          })
        : null;

    return status
      ? JSON.stringify(status)
      : 'Status unavailable. Tell the candidate the recruiter will update them.';
  }

  // D8: a question only the recruiter or client can answer. The candidate
  // gets a holding reply from the model; the main agent is told.
  async escalateToRecruiter(
    inputs: { question?: string },
    candidate: CandidateNode,
    apiToken: string,
  ): Promise<string> {
    const question = inputs?.question?.trim();
    const candidateLane = getCandidateLane();

    if (!question || !candidateLane || !candidate?.id) {
      return 'Could not reach the recruiter. Tell the candidate you will check and come back.';
    }

    const workspaceId =
      await this.workspaceQueryService.getWorkspaceIdFromToken(apiToken);

    if (!workspaceId) {
      return 'Could not reach the recruiter. Tell the candidate you will check and come back.';
    }

    await candidateLane.markAwaitingHuman({
      workspaceId,
      candidateId: candidate.id,
      question,
    });

    return 'The recruiter has been asked. Tell the candidate, briefly, that you are checking and will come back to them. Do not guess an answer.';
  }

  private async scheduleReminderNotifications(
    candidate: CandidateNode,
    meetingStartDateTime: string | undefined,
    meetingEndDateTime: string | undefined,
    apiToken: string,
    timeZone?: string,
  ) {
    // Without a start (and end) time there is nothing to remind about
    if (!meetingStartDateTime || !meetingEndDateTime) {
      return;
    }

    // E2/D7: reminders are delayed jobs that survive restarts
    const candidateLane = getCandidateLane();
    const workspaceId = candidateLane
      ? await this.workspaceQueryService.getWorkspaceIdFromToken(apiToken)
      : null;

    if (candidateLane && workspaceId && candidate?.id) {
      await candidateLane.scheduleInterviewReminders({
        workspaceId,
        candidateId: candidate.id,
        startDateTime: meetingStartDateTime,
        timeZone,
      });
    }
  }

  getTools(): ChatCompletionTool[] {
    return Object.values(LANE_TOOL_DEFINITIONS);
  }
}
