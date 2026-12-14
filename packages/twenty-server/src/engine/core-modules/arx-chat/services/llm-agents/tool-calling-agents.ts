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
import { UpdateChat } from 'src/engine/core-modules/arx-chat/services/candidate-engagement/update-chat';
import { WorkspaceMemberArxService } from 'src/engine/core-modules/arx-chat/services/workspace-member-arx.service';
import { ScheduledJobService } from 'src/engine/core-modules/arx-chat/services/scheduled-job.service';
import { getCandidateLane } from 'src/engine/core-modules/recruiter-agent/utils/candidate-lane-registry.util';
import { WorkspaceMemberUnipileService } from 'src/engine/core-modules/arx-chat/services/workspace-member-unipile.service';
import { CalendarEmailService } from 'src/engine/core-modules/arx-chat/utils/calendar-email';
import {
    EmailTemplates,
    SendEmailFunctionality,
} from 'src/engine/core-modules/arx-chat/utils/send-gmail';
import { CalendarEventType } from 'src/engine/core-modules/calendar-events/services/calendar-data-objects-types';
import { GmailMessageData } from 'src/engine/core-modules/gmail-sender/services/gmail-sender-objects-types';
import { WorkspaceQueryService } from 'src/engine/core-modules/workspace-modifications/workspace-modifications.service';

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
      share_jd: (
        inputs: any,
        candidate: CandidateNode,
        candidateJob: Project,
        chatControl: ChatControlsObjType,
        apiToken: string,
      ) =>
        this.shareJD(inputs, candidate, candidateJob, chatControl, apiToken),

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
    };
  }

  async shareInterviewLink(
    inputs: any,
    candidate: CandidateNode,
    candidateJob: Project,
    twenty_token: string,
  ) {
    // const jobProfile = personNode?.candidates?.edges[0]?.node?.project;

    const videoInterviewUrl =
      candidate?.videoInterview.edges[0].node?.interviewLink?.primaryLinkUrl;
    // console.log("job Profile:", jobProfile);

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
    const workspaceMember = await new WorkspaceMemberArxService(this.staticGraphQLService).getByProject(candidateJob, twenty_token);
    if (!workspaceMember) {
      throw new Error('Workspace member not found for job');
    }

    console.log('workspaceMemberEmail(workspaceMember):', workspaceMemberEmail(workspaceMember));
    const emailData: GmailMessageData = {
      sendEmailNameFrom:
        workspaceMemberDisplayName(workspaceMember),
      sendEmailFrom: workspaceMemberEmail(workspaceMember)!,
      sendEmailTo: candidate?.people?.emails?.primaryEmail,
      subject:
        'Video Interview - ' + candidate?.name + '<>' + companyName,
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

  async sendEmail(
    inputs: any,
    candidate: CandidateNode,
    candidateJob: Project,
    apiToken: string,
  ) {
    const workspaceMember = await new WorkspaceMemberArxService(this.staticGraphQLService).getByProject(candidateJob, apiToken);
    if (!workspaceMember) {
      throw new Error('Workspace member not found for job');
    }

    const emailData: GmailMessageData = {
      sendEmailNameFrom:
        workspaceMemberDisplayName(workspaceMember),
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
      await new ToolCallsProcessing(
        this.workspaceQueryService,
        this.staticGraphQLService,
        this.workspaceMemberUnipileService,
      ).shareJDtoCandidate(candidate, candidateJob, chatControl, apiToken);
      console.log(
        'Function Called:  candidateProfileDataNodeObj:any',
        candidate,
      );
    } catch (error) {
      console.log('Error in shareJD:', error);
    }

    return 'Shared the JD with the candidate and updated the database.';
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
    }
  }

  async updateAnswer(
    inputs: { question: string; answer: string },
    candidate: CandidateNode,
    candidateJob: Project,
    apiToken: string,
  ) {
    // const newQuestionArray = this.questionArray
    const projectId =
      candidate?.project?.id;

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
    console.log(
      'Function Called:  candidateProfileDataNodeObj:any',
      candidate,
    );
    const gptInputs = inputs?.inputs;

    console.log('GPT Inputs:any', gptInputs);

    console.log('Function Called: scheduleMeeting');
    const calendarEventObj: CalendarEventType = {
      summary:
        `${candidate?.name} & ${candidate?.project?.company?.name}` ||
        gptInputs?.summary ||
        'Meeting with the candidate',
      typeOfMeeting: gptInputs?.typeOfMeeting || 'Virtual',
      location: gptInputs?.location || 'Google Meet',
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
          email: candidate?.people?.emails?.primaryEmail ?? '',
          responseStatus: 'needsAction',
        },
      ].filter((attendee) => Boolean(attendee.email?.trim())),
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
    meetingStartDateTime: string,
    meetingEndDateTime: string,
    apiToken: string,
    timeZone?: string,
  ) {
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

    console.log(
      `Scheduled reminders for meeting with ${candidate?.name}:`,
    );
    console.log(`- First reminder: ${nightBeforeMeeting.toISOString()}`);
    console.log(`- Second reminder: ${twoHoursBeforeMeeting.toISOString()}`);
    console.log(`- closeMeetingStatus: ${afterMeetingEndTime.toISOString()}`);
  }

  async setupSecondReminderForMeeting(
    candidate: CandidateNode,
    candidateJob: Project,
    apiToken: string,
  ) {
    const candidateId =
        candidate?.id;

    await new UpdateChat(this.workspaceQueryService, this.staticGraphQLService).createInterimChatQueue(
      'secondInterviewReminder',
      candidateId,
      apiToken,
    );
  }

  async setupFirstReminderForMeeting(
    candidate: CandidateNode,
    candidateJob: Project,
    apiToken: string,
  ) {
    const candidateId =
      candidate?.id;

    await new UpdateChat(
      this.workspaceQueryService,
      this.staticGraphQLService,
    ).createInterimChatQueue(
      'firstInterviewReminder',
      candidateId,
      apiToken,
    );
  }

  async getVideoInterviewTools(
    candidateJob: Project,
  ): Promise<ChatCompletionTool[]> {
    return [
      {
        type: 'function',
        function: {
          name: 'share_interview_link',
          description: 'Share the interview link with the candidate',
        },
      },
    ];
  }

  async getStartChatTools(candidateJob: Project): Promise<ChatCompletionTool[]> {
    const tools = [
      {
        type: 'function' as const,
        function: {
          name: 'share_jd',
          description: 'Share the candidate JD',
        },
      },
      {
        type: 'function' as const,
        function: {
          name: 'update_candidate_profile',
          description: 'Update the candidate profile',
          parameters: {
            type: 'object',
            properties: {
              candidateStatus: {
                type: 'string',
                description: 'The status of the candidate',
              },
            },
            required: ['candidateStatus'],
          },
        },
      },
      {
        type: 'function' as const,
        function: {
          name: 'update_answer',
          description:
            "Update the candidate's answer based on the question asked",
          parameters: {
            type: 'object',
            properties: {
              question: {
                type: 'string',
                description: 'The question asked',
              },
              answer: {
                type: 'string',
                description: 'The answer provided by the candidate',
              },
            },
            required: ['question', 'answer'],
          },
        },
      },
      {
        type: 'function' as const,
        function: {
          name: 'record_screening_answer',
          description:
            'Record one screening answer from the plan, with its 0–2 score. Use this instead of update_answer when a screening plan is given. Call it once per question, right after the candidate answers.',
          parameters: {
            type: 'object',
            properties: {
              questionId: {
                type: 'string',
                description:
                  'The id of the plan question this answers, exactly as given',
              },
              answer: {
                type: 'string',
                description:
                  "The candidate's answer, in their own words, trimmed to the facts",
              },
              score: {
                type: 'number',
                description:
                  '0 = no evidence or wrong, 1 = partial or vague, 2 = specific with numbers, scope and outcome',
              },
            },
            required: ['questionId', 'answer', 'score'],
          },
        },
      },
      {
        type: 'function' as const,
        function: {
          name: 'escalate_to_recruiter',
          description:
            'The candidate asked something only the recruiter or the client can answer (e.g. exact salary approval, client policy, notice-period buyout). Call this instead of guessing, then tell the candidate you are checking.',
          parameters: {
            type: 'object',
            properties: {
              question: {
                type: 'string',
                description: "The candidate's question, in one sentence",
              },
            },
            required: ['question'],
          },
        },
      },
    ];

    return tools;
  }

  async getStartMeetingSchedulingTools(
    candidateJob: Project,
  ): Promise<ChatCompletionTool[]> {
    const tools = [
      {
        type: 'function' as const,
        function: {
          name: 'schedule_meeting',
          description: 'Schedule a meeting with the candidate',
          parameters: {
            type: 'object',
            properties: {
              inputs: {
                type: 'object',
                description: 'Name of the candidate + Client Name',
                properties: {
                  summary: {
                    type: 'string',
                    description: 'Summary of the meeting',
                  },
                  typeOfMeeting: {
                    type: 'string',
                    description:
                      'Type of the meeting, can be either Virtual or In-Person. Default is Virtual.',
                  },
                  location: {
                    type: 'string',
                    description: 'Location of the meeting',
                  },
                  description: {
                    type: 'string',
                    description: 'Description of the meeting',
                  },
                  startDateTime: {
                    type: 'string',
                    format: 'date-time',
                    description:
                      'Start date and time of the meeting in ISO 8601 format',
                  },
                  endDateTime: {
                    type: 'string',
                    format: 'date-time',
                    description:
                      'End date and time of the meeting in ISO 8601 format',
                  },
                  timeZone: {
                    type: 'string',
                    description: 'Time zone of the meeting',
                  },
                },
                required: ['startDateTime', 'endDateTime', 'timeZone'],
              },
              candidateProfileDataNodeObj: {
                type: 'object',
                description: 'Profile data of the candidate',
                properties: {
                  email: {
                    type: 'string',
                    format: 'email',
                    description: 'Email of the candidate',
                  },
                },
                required: ['email'],
              },
            },
            required: ['inputs', 'candidateProfileDataNodeObj'],
          },
        },
      },
      {
        type: 'function' as const,
        function: {
          name: 'update_answer',
          description:
            "Update the candidate's answer based on the question asked",
          parameters: {
            type: 'object',
            properties: {
              question: {
                type: 'string',
                description: 'The question asked',
              },
              answer: {
                type: 'string',
                description: 'The answer provided by the candidate',
              },
            },
            required: ['question', 'answer'],
          },
        },
      },
      {
        type: 'function' as const,
        function: {
          name: 'escalate_to_recruiter',
          description:
            'The candidate asked something only the recruiter or the client can answer (e.g. exact salary approval, client policy, notice-period buyout). Call this instead of guessing, then tell the candidate you are checking.',
          parameters: {
            type: 'object',
            properties: {
              question: {
                type: 'string',
                description: "The candidate's question, in one sentence",
              },
            },
            required: ['question'],
          },
        },
      },
      // {
      //   type: 'function',
      //   function: {
      //     name: 'create_reminder',
      //     description: 'Create a reminder for the candidate',
      //     parameters: {
      //       type: 'object',
      //       properties: {
      //         reminderDuration: {
      //           type: 'string',
      //           description: 'Number of hours for the reminder.',
      //         },
      //       },
      //       required: ['reminderDuration', 'hours'],
      //     },
      //   },
      // },
    ];

    return tools;
  }
}
