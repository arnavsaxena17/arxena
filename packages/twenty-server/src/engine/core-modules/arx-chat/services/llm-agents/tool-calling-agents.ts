import { SchedulerRegistry } from '@nestjs/schedule';

import fuzzy from 'fuzzy';
import { ChatCompletionTool } from 'openai/resources';
import {
  allStatusesArray,
  CandidateNode,
  ChatControlsObjType,
  Project,
  questionTextToKey,
  workspaceMemberDisplayName,
  workspaceMemberEmail,
} from 'twenty-shared';
import { z } from 'zod';

import { FilterCandidates } from 'src/engine/core-modules/arx-chat/services/candidate-engagement/filter-candidates';
import { VideoInterviewChatProcesses } from 'src/engine/core-modules/arx-chat/services/candidate-engagement/start-video-interview-chat-processes';
import { UpdateChat } from 'src/engine/core-modules/arx-chat/services/candidate-engagement/update-chat';
import { ScheduledJobService } from 'src/engine/core-modules/arx-chat/services/scheduled-job.service';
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
import { WorkspaceQueryService } from 'src/engine/core-modules/workspace-modifications/workspace-modifications.service';

import {
  LANE_STAGE_TOOLS,
  LANE_TOOL_DEFINITIONS,
  type LaneToolName,
} from 'src/engine/core-modules/arx-chat/services/llm-agents/lane-tool-definitions';
import { StaticGraphQLService } from 'src/engine/core-modules/graphql/static-graphql.service';
import { ToolCallsProcessing } from './tool-calls-processing';

// A lane wait is a durable wake-up, so it is capped rather than unbounded
const MAX_WAIT_MINUTES = 30 * 24 * 60;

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

  // Candidates this instance has already deferred a follow-up for. A tool
  // instance lives for one turn, so this is the "one wait per turn" guard.
  private readonly waitedThisTurn = new Set<string>();

  getAvailableFunctions(candidateJob: Project, apiToken: string) {
    return {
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

      update_candidate_profile: (
        inputs: any,
        candidate: CandidateNode,
        candidateJob: Project,
        chatControl: ChatControlsObjType,
        apiToken: string,
      ) =>
        this.updateCandidateProfile(inputs, candidate, candidateJob, apiToken),

      update_answer: (
        inputs: { question: string; answer: string },
        candidate: CandidateNode,
        candidateJob: Project,
        chatControl: ChatControlsObjType,
        apiToken: string,
      ) => this.updateAnswer(inputs, candidate, candidateJob, apiToken),

      record_screening_answer: (
        inputs: { questionId: string; answer: string; score: number },
        candidate: CandidateNode,
        candidateJob: Project,
        chatControl: ChatControlsObjType,
        apiToken: string,
      ) => this.recordScreeningAnswer(inputs, candidate, apiToken),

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

      wait_then: (
        inputs: { durationInMinutes?: number; directive?: string },
        candidate: CandidateNode,
        candidateJob: Project,
        chatControl: ChatControlsObjType,
        apiToken: string,
      ) => this.waitThen(inputs, candidate, apiToken),
    };
  }

  // The lane's own "wait then act": a durable wake-up, not a paused turn. The
  // candidate model can defer its follow-up (e.g. send the video link
  // tomorrow) without the master agent having to schedule it.
  async waitThen(
    inputs: { durationInMinutes?: number; directive?: string },
    candidate: CandidateNode,
    apiToken: string,
  ): Promise<string> {
    const directive = inputs?.directive?.trim();
    const durationInMinutes = inputs?.durationInMinutes;
    const candidateLane = getCandidateLane();

    if (!directive || !candidateLane || !candidate?.id) {
      return 'Could not schedule the follow-up. Reply to the candidate now instead.';
    }

    if (
      typeof durationInMinutes !== 'number' ||
      !Number.isFinite(durationInMinutes) ||
      durationInMinutes <= 0
    ) {
      return 'The wait needs a positive number of minutes. Reply to the candidate now instead.';
    }

    const cappedMinutes = Math.min(durationInMinutes, MAX_WAIT_MINUTES);
    const workspaceId =
      await this.workspaceQueryService.getWorkspaceIdFromToken(apiToken);

    if (!workspaceId) {
      return 'Could not schedule the follow-up. Reply to the candidate now instead.';
    }

    // One wait per turn: a second call would replace the first, silently
    // dropping the follow-up the model already committed to
    if (this.waitedThisTurn.has(candidate.id)) {
      return 'A follow-up is already scheduled for this turn. Reply to the candidate now instead.';
    }

    this.waitedThisTurn.add(candidate.id);

    await candidateLane.scheduleWakeUp({
      workspaceId,
      candidateId: candidate.id,
      kind: 'scheduled_action',
      at: new Date(Date.now() + cappedMinutes * 60 * 1000),
      note: directive,
    });

    return `Follow-up scheduled in ${cappedMinutes} minute(s). Reply with "#DONTRESPOND#" now; you will be woken to do it.`;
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
        status: 'VIDEO_INTERVIEW_SHARED',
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

  async updateCandidateProfile(
    inputs: any,
    candidate: CandidateNode,
    candidateJob: Project,
    apiToken: string,
  ) {
    try {
      console.log('UPDATE CANDIDATE PROFILE CALLED AND UPDATING TO ::', inputs);
      console.log(
        'Function Called:  candidateProfileDataNodeObj:any',
        candidate,
      );
      // const status: statuses = 'RECRUITER_INTERVIEW';
      await new ToolCallsProcessing(
        this.workspaceQueryService,
        this.staticGraphQLService,
        this.workspaceMemberUnipileService,
      ).updateCandidateStatus(candidate, inputs.candidateStatus, apiToken);

      return 'Updated the candidate profile.';
    } catch (error) {
      console.log('Error in updateCandidateProfile:', error);

      return 'Could not update the candidate profile. Do not tell the candidate it was updated.';
    }
  }

  async updateAnswer(
    inputs: { question: string; answer: string },
    candidate: CandidateNode,
    candidateJob: Project,
    apiToken: string,
  ) {
    // const newQuestionArray = this.questionArray
    const projectId = candidate?.project?.id;

    const { questionIdArray, questionArray } = await new FilterCandidates(
      this.workspaceQueryService,
      this.staticGraphQLService,
    ).fetchQuestionsByProjectId(projectId, apiToken);
    const results = fuzzy.filter(inputs.question, questionArray);
    const matches = results.map(function (el) {
      return el.string;
    });

    console.log('The matches are:', matches);
    const mostSimilarQuestion = questionIdArray?.filter(
      (questionObj) => questionObj.question == matches[0],
    );

    const AnswerMessageObj = {
      question: matches[0] || inputs.question,
      questionKey: questionTextToKey(matches[0] || inputs.question),
      name: inputs.answer,
      candidateId: candidate?.id,
    };

    await new ToolCallsProcessing(
      this.workspaceQueryService,
      this.staticGraphQLService,
      this.workspaceMemberUnipileService,
    ).updateAnswerInDatabase(
      candidate,
      AnswerMessageObj,
      candidateJob,
      apiToken,
    );
    try {
      console.log(
        'Function Called:  candidateProfileDataNodeObj:any',
        candidate,
      );
      console.log('Function Called: updateAnswer');
    } catch {
      console.log('Update Answer in Database working');
    }

    return 'Updated the candidate updateAnswer.';
  }

  // The plan's answer path: the score goes into candidateFlags and the text
  // into otherFields, so the recruiter sees both the answer and the total.
  async recordScreeningAnswer(
    inputs: { questionId: string; answer: string; score: number },
    candidate: CandidateNode,
    apiToken: string,
  ): Promise<string> {
    const candidateLane = getCandidateLane();
    const questionId = inputs?.questionId?.trim();
    const answer = inputs?.answer?.trim();
    const score = Number(inputs?.score);

    if (!candidateLane || !candidate?.id || !questionId || !answer) {
      return 'Could not record the answer. Ask the candidate again, briefly.';
    }

    if (!Number.isFinite(score)) {
      return 'Could not record the answer: the score must be 0, 1 or 2.';
    }

    const workspaceId =
      await this.workspaceQueryService.getWorkspaceIdFromToken(apiToken);

    if (!workspaceId) {
      return 'Could not record the answer. Ask the candidate again, briefly.';
    }

    const { result, status } = await candidateLane.recordScreeningAnswer({
      workspaceId,
      candidateId: candidate.id,
      questionId,
      answer,
      score,
    });

    if (!result) {
      return 'Could not record the answer: that question is not in the plan.';
    }

    if (status === 'CANDIDATE_DECLINED_OPPORTUNITY') {
      return `Recorded. The answer disqualifies the candidate (${result.disqualifiedBy.join(', ')}). Stop the screening, thank them, and tell them the recruiter will be in touch.`;
    }

    if (result.outcome === 'pass') {
      return `Recorded. Total ${result.total} of ${result.maxScore}, which passes. Tell the candidate the recruiter will get back to them with next steps.`;
    }

    if (result.outcome === 'incomplete') {
      return `Recorded. Total so far ${result.total} of ${result.maxScore}. Ask the next question.`;
    }

    return `Recorded. Total ${result.total} of ${result.maxScore}, below the pass mark. Finish the remaining questions, then tell the candidate the recruiter will get back to them.`;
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
      candidateJob,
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

    const freeSlots = booking.freeSlots
      .map((slot) => `${slot.start} (${slot.timeZone})`)
      .join(', ');

    return `Not booked: ${booking.reason}. ${freeSlots ? `Offer one of these free slots instead: ${freeSlots}.` : 'No offered slots are free; tell the candidate the recruiter will share new times.'}`;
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
    candidateJob: Project,
    meetingStartDateTime: string | undefined,
    meetingEndDateTime: string | undefined,
    apiToken: string,
    timeZone?: string,
  ) {
    // Without a start (and end) time there is nothing to remind about
    if (!meetingStartDateTime || !meetingEndDateTime) {
      return;
    }

    // E2/D7: reminders are delayed jobs that survive restarts; only the
    // meeting closure below still runs on an in-memory timer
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

    const remindersAreDurable = !!(candidateLane && workspaceId);
    // Import the ScheduledJobService
    const scheduledJobService = new ScheduledJobService(
      new SchedulerRegistry(),
      this.workspaceQueryService,
      this.staticGraphQLService,
    );
    const meetingStartTime = new Date(meetingStartDateTime);

    // 1. Schedule first reminder (8:30 PM the night before)
    const nightBeforeMeeting = new Date(meetingStartTime);

    nightBeforeMeeting.setDate(nightBeforeMeeting.getDate() - 1); // One day before
    nightBeforeMeeting.setHours(20, 30, 0, 0); // 8:30 PM

    const twoHoursBeforeMeeting = new Date(meetingStartTime);

    twoHoursBeforeMeeting.setHours(twoHoursBeforeMeeting.getHours() - 2);

    const twoMinutesFromNow = new Date();

    console.log(
      `- Test reminder  time now: ${twoMinutesFromNow.toISOString()}`,
    );
    twoMinutesFromNow.setMinutes(twoMinutesFromNow.getMinutes() + 2);
    console.log(
      `- Test reminder firstInterviewReminder 2 minutes from now: ${twoMinutesFromNow.toISOString()}`,
    );
    const fourMinutesFromNow = new Date();

    fourMinutesFromNow.setMinutes(fourMinutesFromNow.getMinutes() + 4);
    console.log(
      `- Test reminder secondInterviewReminder 4 minutes from now: ${fourMinutesFromNow.toISOString()}`,
    );
    const meetingEndTime = new Date(meetingEndDateTime);
    const afterMeetingEndTime = new Date(meetingEndTime);

    afterMeetingEndTime.setMinutes(afterMeetingEndTime.getMinutes() + 5);
    const sixMinutesFromNow = new Date();

    sixMinutesFromNow.setMinutes(sixMinutesFromNow.getMinutes() + 6);
    console.log(
      `- Test reminder closeMeetingStatus 6 minutes from now: ${sixMinutesFromNow.toISOString()}`,
    );
    // Schedule the test reminder
    // Data payload for the first reminder
    const firstReminderData = {
      action: 'firstInterviewReminder',
      candidate,
      candidateJob,
      apiToken,
      meetingStartTime,
    };
    const secondReminderData = {
      action: 'secondInterviewReminder',
      candidate,
      candidateJob,
      apiToken,
      meetingStartTime,
    };
    const meetingClosureData = {
      action: 'closeMeetingStatus',
      candidate,
      candidateJob,
      apiToken,
      meetingTime: meetingStartTime,
    };

    // Schedule the reminders/ tasks
    if (process.env.NODE_ENV === 'production') {
      if (!remindersAreDurable) {
        scheduledJobService.scheduleJobForSpecificTime(
          firstReminderData,
          nightBeforeMeeting,
        );
        scheduledJobService.scheduleJobForSpecificTime(
          secondReminderData,
          twoHoursBeforeMeeting,
        );
      }
      scheduledJobService.scheduleJobForSpecificTime(
        meetingClosureData,
        afterMeetingEndTime,
      );
    } else {
      if (!remindersAreDurable) {
        scheduledJobService.scheduleJobForSpecificTime(
          firstReminderData,
          twoMinutesFromNow,
        );
        scheduledJobService.scheduleJobForSpecificTime(
          secondReminderData,
          fourMinutesFromNow,
        );
      }
      scheduledJobService.scheduleJobForSpecificTime(
        meetingClosureData,
        sixMinutesFromNow,
      );
    }

    console.log(`Scheduled reminders for meeting with ${candidate?.name}:`);
    console.log(`- First reminder: ${nightBeforeMeeting.toISOString()}`);
    console.log(`- Second reminder: ${twoHoursBeforeMeeting.toISOString()}`);
    console.log(`- closeMeetingStatus: ${afterMeetingEndTime.toISOString()}`);
  }

  async setupSecondReminderForMeeting(
    candidate: CandidateNode,
    candidateJob: Project,
    apiToken: string,
  ) {
    const candidateId = candidate?.id;

    await new UpdateChat(
      this.workspaceQueryService,
      this.staticGraphQLService,
    ).createInterimChatQueue('secondInterviewReminder', candidateId, apiToken);
  }

  async setupFirstReminderForMeeting(
    candidate: CandidateNode,
    candidateJob: Project,
    apiToken: string,
  ) {
    const candidateId = candidate?.id;

    await new UpdateChat(
      this.workspaceQueryService,
      this.staticGraphQLService,
    ).createInterimChatQueue('firstInterviewReminder', candidateId, apiToken);
  }

  // The tools a stage may call, as data. Adding a tool to a stage used to mean
  // editing one of three hardcoded arrays; it is now one line here.
  async getToolsForStage(
    candidateJob: Project,
    stage: string,
  ): Promise<ChatCompletionTool[]> {
    const allowed: LaneToolName[] =
      LANE_STAGE_TOOLS[stage] ?? LANE_STAGE_TOOLS.startChat;

    return allowed.map(
      (name) => LANE_TOOL_DEFINITIONS[name] as ChatCompletionTool,
    );
  }

  async getVideoInterviewTools(
    candidateJob: Project,
  ): Promise<ChatCompletionTool[]> {
    // Kept for callers that still name the old stage; the video interview is
    // now a tool inside startChat
    return this.getToolsForStage(candidateJob, 'startChat');
  }

  async getStartChatTools(
    candidateJob: Project,
  ): Promise<ChatCompletionTool[]> {
    return this.getToolsForStage(candidateJob, 'startChat');
  }

  async getStartMeetingSchedulingTools(
    candidateJob: Project,
  ): Promise<ChatCompletionTool[]> {
    return this.getToolsForStage(candidateJob, 'startMeetingSchedulingChat');
  }
}
