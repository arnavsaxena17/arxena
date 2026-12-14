import { isNonEmptyString } from '@sniptt/guards';
import { z } from 'zod';
import {
  allStatusesArray,
  CandidateNode,
  graphqlQueryToFetchProjectPrompts,
  Project,
  type ScreeningPlan,
  statusesArray,
  workspaceMemberFirstName,
  type WorkspaceMemberArxGraphqlNode,
} from 'twenty-shared';

import { FilterCandidates } from 'src/engine/core-modules/arx-chat/services/candidate-engagement/filter-candidates';
import { WorkspaceMemberArxService } from 'src/engine/core-modules/arx-chat/services/workspace-member-arx.service';
import { StaticGraphQLService } from 'src/engine/core-modules/graphql/static-graphql.service';
import { buildScreeningPrompt } from 'src/engine/core-modules/recruiter-agent/utils/candidate-lane.util';
import { getCandidateLane } from 'src/engine/core-modules/recruiter-agent/utils/candidate-lane-registry.util';
import { NameProcessor } from 'src/engine/core-modules/workspace-modifications/object-apis/data/nameProcessor';
import { resolveProjectPrompt } from 'src/engine/core-modules/workspace-modifications/object-apis/data/prompts';
import { WorkspaceQueryService } from 'src/engine/core-modules/workspace-modifications/workspace-modifications.service';

const commaSeparatedStatuses = statusesArray.join(', ');

// const candidateProfileObjAllData =  candidateProfile

export class PromptingAgents {
  constructor(
    private readonly workspaceQueryService: WorkspaceQueryService,
    private readonly staticGraphQLService: StaticGraphQLService,
  ) {}
  currentConversationStage = z.object({
    stageOfTheConversation: z.enum(allStatusesArray),
  });

  async convertToBulletPoints(steps: {
    [x: string]: any;
    1?: string;
    2?: string;
    3?: string;
    4?: string;
  }) {
    let result = '';

    for (const key in steps) {
      result += `${key}. ${steps[key]}\n`;
    }

    return result;
  }

  async getQuestionsToAsk(
    candidate: CandidateNode,
    candidateJob: Project,
    apiToken: string,
  ) {
    let questions: string[] = [];
    const location = candidateJob.jobLocation;
    const projectId = candidate?.project?.id;

    console.log('Project Name:', candidate?.project?.name);

    // A screening plan decides the questions and their order; the flat
    // chatQuestions list is the fallback for projects without one
    const screening = await this.getScreeningPlanForCandidate(
      candidate,
      apiToken,
    );

    if (screening) {
      return screening.plan.questions.map(
        (question, index) =>
          `${index + 1}. ${question.text.replace('{location}', location)}`,
      );
    }

    const { questionArray, questionIdArray } = await new FilterCandidates(
      this.workspaceQueryService,
      this.staticGraphQLService,
    ).fetchQuestionsByProjectId(projectId, apiToken);
    // Hardcoded questions to ask if no questions are found in the database

    const hardCodedQuestions = [
      'Are you okay to relocate to {location}?',
      'What is your current & expected CTC?',
      'What is your notice period?',
    ];

    if (questionArray.length == 0) {
      questions = hardCodedQuestions;
    } else {
      questions = questionArray;
    }
    if (candidateJob.name == 'Transcom') {
      questions = [
        'What is your current and expected CTC?',
        "This is an in-office role - Are you okay to work in a shift based out of Transcom's Kharadi office?",
        'What is your notice period/ How soon can you join?',
        'What is your Aadhaar Number?',
      ];
    }
    const formattedQuestions = questions.map(
      (question, index) =>
        `${index + 1}. ${question.replace('{location}', location)}`,
    );

    console.log('Final Formatted questions::', formattedQuestions);

    return formattedQuestions;
  }

  // The plan lives on the project (or, for per_candidate, on the candidate).
  // Reached through the candidate-lane registry because this class is built
  // with `new`, outside Nest DI.
  private async getScreeningPlanForCandidate(
    candidate: CandidateNode,
    apiToken: string,
  ): Promise<{
    plan: ScreeningPlan;
    answeredQuestionIds: string[];
  } | null> {
    const candidateLane = getCandidateLane();

    if (!candidateLane || !candidate?.id) {
      return null;
    }

    try {
      const workspaceId =
        await this.workspaceQueryService.getWorkspaceIdFromToken(apiToken);

      if (!workspaceId) {
        return null;
      }

      return await candidateLane.getScreeningPlan({
        workspaceId,
        candidateId: candidate.id,
      });
    } catch (error) {
      console.error('Error fetching the screening plan:', error);

      return null;
    }
  }

  async getVideoInterviewPrompt(
    candidate: CandidateNode,
    candidateJob: Project,
    apiToken: string,
  ) {
    const jobProfile = candidate?.project;
    const current_job_position = jobProfile.name;
    const candidate_conversation_summary =
      'The candidate has mentioned that he/ she is interested in the role. They are okay to relocate and their salary falls in the bracket that the client is hiring for';
    // const VIDEO_INTERVIEW_PROMPT =

    const variables = {
      candidate_conversation_summary: candidate_conversation_summary,
      current_job_position: current_job_position,
      jobProfile: jobProfile,
      candidate: candidate,
    };

    console.log('Generated system prompt for getVideoInterviewPrompt:');
    const VIDEO_INTERVIEW_PROMPT_STRINGIFIED =
      await this.getPromptByProjectIdAndName(
        jobProfile.id,
        'VIDEO_INTERVIEW_PROMPT',
        apiToken,
      );
    const VIDEO_INTERVIEW_PROMPT = this.replaceTemplateVariables(
      VIDEO_INTERVIEW_PROMPT_STRINGIFIED,
      variables,
    );

    return VIDEO_INTERVIEW_PROMPT;
  }

  async getPromptByProjectIdAndName(
    projectId: string,
    promptName: string,
    apiToken: string,
  ) {
    console.log('promptName to fetch for projectId::', projectId, promptName);

    try {
      const response = await this.staticGraphQLService.executeGraphQL(
        graphqlQueryToFetchProjectPrompts,
        { objectRecordId: projectId },
        apiToken,
      );
      const project =
        response?.data?.data?.project ??
        response?.data?.project ??
        response?.project;
      const resolved = resolveProjectPrompt(project?.prompts, promptName);

      if (resolved) {
        return resolved;
      }
    } catch (error) {
      console.error('Error fetching project prompts, using defaults:', error);
    }

    const fallback = resolveProjectPrompt(undefined, promptName);

    if (fallback) {
      return fallback;
    }

    throw new Error('No prompt found for the given projectId and name.');
  }

  replaceTemplateVariables(
    template: string,
    variables: Record<string, any>,
  ): string {
    const templateVariables = template.replace(
      /\${([^}]+)}/g,
      (match, path) => {
        try {
          const parts = path.split(/\??\./).filter(Boolean);
          let value = variables;

          for (const part of parts) {
            if (value === null || value === undefined) {
              return match;
            }
            value = value[part];
          }

          return value !== null && value !== undefined ? String(value) : match;
        } catch (error) {
          console.log(`Error replacing template variable ${path}:`, error);

          return match; // Return original placeholder on error
        }
      },
    );
    const cleanedTemplate = templateVariables.replace(
      /\\(?!\n)(?!t)(?!r)(?!b)(?!f)(?!v)/g,
      '',
    );

    return cleanedTemplate;
  }

  async getStartChatPrompt(
    candidate: CandidateNode,
    candidateJob: Project,
    apiToken: string,
  ) {
    const isOutreachSalesChat =
      isNonEmptyString(candidate.outreachSequenceStage) ||
      isNonEmptyString(candidateJob.outreachWorkflowId);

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

    const nameProcessor = new NameProcessor();
    nameProcessor.processName(candidate.name);
    const candidateWithProcessedName = {
      ...candidate,
      firstName: nameProcessor.masterDataJson.first_name,
      lastName: nameProcessor.masterDataJson.last_name,
    };

    if (isOutreachSalesChat) {
      const SYSTEM_PROMPT_STRINGIFIED = await this.getPromptByProjectIdAndName(
        candidateJob.id,
        'OUTREACH_SALES_CHAT_PROMPT',
        apiToken,
      );
      const SYSTEM_PROMPT = this.replaceTemplateVariables(
        SYSTEM_PROMPT_STRINGIFIED,
        {
          candidate: candidateWithProcessedName,
          workspaceMember,
          workspaceCompany,
          jobProfile: candidate?.project,
          candidate_conversation_summary:
            this.buildOutreachConversationSummary(candidate),
        },
      );

      console.log('Generated getStartChatPrompt sales prompt:', SYSTEM_PROMPT);

      return SYSTEM_PROMPT;
    }

    let receiveCV;

    receiveCV = `If they have shared their interest after going through the JD, ask the candidate to share a copy of their updated CV prior to the meeting.
    If they say that you can take the CV from naukri, tell them that you would require a copy for records directly from them for candidate confirmation purposes.`;
    receiveCV = ``;
    const questionArray = await this.getQuestionsToAsk(
      candidate,
      candidateJob,
      apiToken,
    );
    const filteredQuestionArray = questionArray.filter(
      (question) => !question.toLowerCase().includes('aadhaar'),
    );

    console.log('filteredQuestionArray::', filteredQuestionArray);
    const formattedQuestions =
      '\t' +
      filteredQuestionArray
        .map((question, index) => `${index + 1}. ${question}`)
        .join('\n\t');

    console.log('formattedQuestions::', formattedQuestions);
    let workingConditions = ``;

    if (candidateJob.name.includes('customer')) {
      workingConditions = `
          - 6-day working week with 1 rotational week off.
          - Last logout time for females: 8 pm.
          - Self-traveling required.
          - Location: Kharadi, Pune.`;
    } else if (candidateJob.name.includes('recruit')) {
      workingConditions = `
      - 6-day working week with 1 rotational week off.
      - Self-traveling required.
      - Location: Chennai.`;
    }

    let mannerOfAskingQuestions;

    // A screening plan asks one question per message; the flat list keeps the
    // old single-message behaviour
    const screeningPlan = await this.getScreeningPlanForCandidate(
      candidate,
      apiToken,
    );

    mannerOfAskingQuestions = screeningPlan
      ? 'Ask these questions one at a time, in order, one per message. Wait for the answer before the next.'
      : 'Ask these questions in a single message and ask the candidate to answer each of them.';

    const dayText = this.getCallAvailabilityDayText();
    const variables = {
      candidate: candidateWithProcessedName,
      jobProfile: candidate?.project,
      workspaceMember: workspaceMember,
      workspaceCompany,
      receiveCV: receiveCV,
      formattedQuestions: formattedQuestions,
      mannerOfAskingQuestions: mannerOfAskingQuestions,
      screeningPlan: screeningPlan
        ? buildScreeningPrompt({
            plan: screeningPlan.plan,
            answeredQuestionIds: screeningPlan.answeredQuestionIds,
          })
        : '',
      workingConditions: workingConditions,
      dayText,
    };

    const SYSTEM_PROMPT_STRINGIFIED = await this.getPromptByProjectIdAndName(
      candidateJob.id,
      'START_CHAT_PROMPT',
      apiToken,
    );
    const SYSTEM_PROMPT = this.replaceTemplateVariables(
      SYSTEM_PROMPT_STRINGIFIED,
      variables,
    );

    const firstChatMessage = this.buildStartChatFirstMessage(variables);
    const SYSTEM_PROMPT_WITH_FORMATTING = `${SYSTEM_PROMPT.trim()}

        For all WhatsApp messages, put each logical sentence or paragraph on its own line. Use a blank line between the greeting, introduction, role pitch, and call-to-action. Never send one long single-line wall of text.
        Your first message when you receive the prompt "startChat" must be exactly:
${firstChatMessage}`;

    console.log(
      'Generated getStartChatPrompt prompt:',
      SYSTEM_PROMPT_WITH_FORMATTING,
    );

    return SYSTEM_PROMPT_WITH_FORMATTING;
  }

  private buildOutreachConversationSummary(candidate: CandidateNode): string {
    const edges = candidate.chatMessages?.edges ?? [];
    const lines = edges
      .map((edge) => {
        const node = edge?.node;
        const message = node?.message?.trim();

        if (!isNonEmptyString(message)) {
          return null;
        }

        const sender = node?.name ?? 'Message';

        return `${sender}: ${message}`;
      })
      .filter(isNonEmptyString);

    return lines.slice(-12).join('\n');
  }

  private getCallAvailabilityDayText(): 'today' | 'tomorrow' {
    const currentISTTime = new Date().toLocaleString('en-US', {
      timeZone: 'Asia/Kolkata',
    });
    const currentHour = new Date(currentISTTime).getHours();

    return currentHour < 17 ? 'today' : 'tomorrow';
  }

  private buildStartChatFirstMessage(variables: {
    candidate: { firstName?: string };
    workspaceMember: WorkspaceMemberArxGraphqlNode;
    workspaceCompany: { companyName?: string | null; summary?: string | null };
    jobProfile: {
      name?: string;
      companyDetails?: string;
      jobLocation?: string;
    };
    dayText?: 'today' | 'tomorrow';
  }): string {
    const { candidate, workspaceMember, workspaceCompany, jobProfile } =
      variables;
    const dayText = variables.dayText ?? this.getCallAvailabilityDayText();
    const companyDescription = workspaceCompany?.summary?.trim();
    const companySuffix = companyDescription ? `, ${companyDescription}` : '';
    const companyDetails = jobProfile?.companyDetails?.trim() ?? '';
    const companyDetailsSegment = companyDetails
      ? ` for ${companyDetails}`
      : '';

    return [
      `Hey ${candidate.firstName ?? 'there'},`,
      '',
      `I'm ${workspaceMemberFirstName(workspaceMember)}, ${workspaceMember.jobTitle ?? ''} at ${workspaceCompany.companyName ?? ''}${companySuffix}.`,
      '',
      `I'm hiring for a ${jobProfile?.name ?? ''} role${companyDetailsSegment} based out of ${jobProfile?.jobLocation ?? ''} and got your application on my job posting. I believe this might be a good fit.`,
      '',
      `Wanted to speak to you in regards your interests in our new role. Would you be available for a short call sometime ${dayText}?`,
    ].join('\n');
  }

  async getStartMeetingSchedulingPrompt(
    candidate: CandidateNode,
    candidateJob: Project,
    apiToken: string,
  ) {
    try {
      return this.getOnlineStartMeetingSchedulingPrompt(
        candidate,
        candidateJob,
        apiToken,
      );
    } catch (error) {
      console.log('Error in getStartMeetingSchedulingPrompt:', error);
    }
  }

  async getInPersonMeetingSchedulingPrompt(
    candidate: CandidateNode,
    candidateJob,
    apiToken: string,
  ) {
    // async getStartMeetingScheduling(personNode, candidateJob, apiToken:string){
    try {
      const candidate_conversation_summary = ``;
      const meeting_type = 'In-Person meeting';
      const secondary_available_slots =
        '12PM-3PM, 4PM -6PM on the 24th and 25th August 2024';
      const primary_available_slots = `12PM-3PM, 4PM -6PM on the 24th and 25th August 2024`;
      const interviewLocation = 'Kharadi, Pune';
      const interviewTiming = '11AM';
      const variables = {
        candidate_conversation_summary: candidate_conversation_summary,
        meeting_type: meeting_type,
        secondary_available_slots: secondary_available_slots,
        primary_available_slots: primary_available_slots,
        interviewLocation: interviewLocation,
        interviewTiming: interviewTiming,
        candidate: candidate,
      };

      const IN_PERSON_MEETING_SCHEDULING_PROMPT_STRINGIFIED =
        await this.getPromptByProjectIdAndName(
          candidateJob.id,
          'IN_PERSON_MEETING_SCHEDULING_PROMPT',
          apiToken,
        );
      const IN_PERSON_MEETING_SCHEDULING_PROMPT = this.replaceTemplateVariables(
        IN_PERSON_MEETING_SCHEDULING_PROMPT_STRINGIFIED,
        variables,
      );

      console.log(
        'Generated IN_PERSON_MEETING_SCHEDULING_PROMPT prompt:',
        IN_PERSON_MEETING_SCHEDULING_PROMPT,
      );

      return IN_PERSON_MEETING_SCHEDULING_PROMPT;
    } catch (error) {
      console.error('Error in getInPersonMeetingSchedulingPrompt:', error);
      throw error;
    }
  }

  async getOnlineStartMeetingSchedulingPrompt(
    candidate: CandidateNode,
    candidateJob,
    apiToken: string,
  ) {
    try {
      const candidate_conversation_summary = ``;
      const meeting_type = 'Online meeting';
      const secondarySlotsDate = new Date();

      secondarySlotsDate.setDate(secondarySlotsDate.getDate() + 3);
      const secondary_available_slots = `Any 30 mins between 12PM-3PM, 4PM -6PM on the ${secondarySlotsDate.toLocaleDateString('en-US', { day: 'numeric', month: 'long', year: 'numeric' })}`;
      const primarySlotsDate = new Date();

      primarySlotsDate.setDate(primarySlotsDate.getDate() + 2);
      const primary_available_slots = `Any 30 mins between 12PM-3PM, 4PM -6PM on the ${primarySlotsDate.toLocaleDateString('en-US', { day: 'numeric', month: 'long', year: 'numeric' })}`;
      const variables = {
        candidate_conversation_summary: candidate_conversation_summary,
        meeting_type: meeting_type,
        secondary_available_slots: secondary_available_slots,
        primary_available_slots: primary_available_slots,
        candidate: candidate,
      };
      const ONLINE_MEETING_PROMPT_STRINGIFIED =
        await this.getPromptByProjectIdAndName(
          candidateJob.id,
          'ONLINE_MEETING_PROMPT',
          apiToken,
        );
      const ONLINE_MEETING_PROMPT = this.replaceTemplateVariables(
        ONLINE_MEETING_PROMPT_STRINGIFIED,
        variables,
      );

      console.log(
        'Generated IN_PERSON_MEETING_SCHEDULING_PROMPT prompt:',
        ONLINE_MEETING_PROMPT,
      );

      return ONLINE_MEETING_PROMPT;
    } catch (error) {
      console.error('Error in getOnlineStartMeetingSchedulingPrompt:', error);
      throw error;
    }
  }

  async getWalkinMeetingSchedulingPrompt(
    candidate: CandidateNode,
    candidateJob,
    apiToken: string,
  ) {
    try {
      const candidate_conversation_summary = ``;
      const meeting_type = 'In-Person meeting';
      const interviewLocation = 'Kharadi, Pune';
      const interviewAddress =
        'Transcom India, Office No 1501, 1508, Nayati Enthral, Sr No 12/1A, Mundhwa - Kharadi Bypass, Kharadi South Main Road, Kharadi, Pune, Maharashtra - 411014';
      const googleMapsLocation = 'https://maps.app.goo.gl/nAtTbrQDqcjaCcmm8';
      const clientCompanyNameShort = 'Transcom';
      const contactPerson = 'Gayatri Soni';
      const whatHappensAtTheMeeting =
        'the meeting would be to discuss their experience, motivations and interests. There will also be a versant test at the office.';
      const meetingTime = '11AM';
      const meetingDate = new Date();

      meetingDate.setDate(meetingDate.getDate() + 2);
      // Ensure the meeting date is not a Sunday
      while (meetingDate.getDay() === 0) {
        meetingDate.setDate(meetingDate.getDate() + 1);
      }
      const formattedMeetingWeekdayDate = meetingDate.toLocaleDateString(
        'en-US',
        { weekday: 'short', month: 'short', day: 'numeric' },
      );
      const formattedMeetingWeekday = meetingDate.toLocaleDateString('en-US', {
        month: 'short',
        day: 'numeric',
      });
      const today = new Date().toLocaleDateString('en-US', {
        weekday: 'short',
        month: 'short',
        day: 'numeric',
        year: 'numeric',
      });
      const variables = {
        candidate_conversation_summary: candidate_conversation_summary,
        meeting_type: meeting_type,
        interviewLocation: interviewLocation,
        interviewAddress: interviewAddress,
        googleMapsLocation: googleMapsLocation,
        contactPerson: contactPerson,
        whatHappensAtTheMeeting: whatHappensAtTheMeeting,
        clientCompanyNameShort: clientCompanyNameShort,
        meetingTime: meetingTime,
        formattedMeetingWeekdayDate: formattedMeetingWeekdayDate,
        formattedMeetingWeekday: formattedMeetingWeekday,
        today: today,
        candidate: candidate,
      };
      const WALKIN_MEETING_SCHEDULING_PROMPT_STRINGIFIED =
        await this.getPromptByProjectIdAndName(
          candidateJob.id,
          'WALKIN_MEETING_SCHEDULING_PROMPT',
          apiToken,
        );
      const WALKIN_MEETING_SCHEDULING_PROMPT = this.replaceTemplateVariables(
        WALKIN_MEETING_SCHEDULING_PROMPT_STRINGIFIED,
        variables,
      );

      console.log(
        'Generated WALKIN_MEETING_SCHEDULING_PROMPT prompt:',
        WALKIN_MEETING_SCHEDULING_PROMPT,
      );

      return WALKIN_MEETING_SCHEDULING_PROMPT;
    } catch (error) {
      console.error('Error in getWalkinMeetingSchedulingPrompt:', error);
      throw error;
    }
  }

  async getTimeManagementPrompt(candidate: CandidateNode) {
    // const TIME_MANAGEMENT_PROMPT = `
    //   The current time is `+ new Date() +`. Calculate the amount of time that has passed from the last message. If the time elapsed has gone beyond 1 minute and less than 5 minutes and the user has not been sent the first reminder, Return the stage as "reminder_necessary" else return "reminder_unnecessary". Do not return any other text.
    // `;
    const TIME_MANAGEMENT_PROMPT =
      `
      The current time is ` +
      new Date() +
      `. Continue the conversation with the candidate based on the message history.
    `;

    return TIME_MANAGEMENT_PROMPT;
  }

  async getReminderSystemPrompt() {
    const REMINDER_SYSTEM_PROMPT = `
    Read the message history. This candidate hasn't responded in a while. Remind this candidate. If the candidate has already been reminded, reply with "#DONTRESPOND#" exact string.
    `;

    console.log('Using reminder prompt');

    return REMINDER_SYSTEM_PROMPT;
  }

  async getStageWiseActivity() {
    const stageWiseActions = {
      'Initial Outreach': [
        `
        The recruiter introduces themselves and their company, mentions the specific role, and the candidate has responded in some manner. 
        The candidate might ask questions about we found their profile or which platform. Answer accordingly.  
        The candidate might directly propose a time to speak/ meet or ask for more details. In either case, share the JD with the candidate and ask them for their interest
        `,
      ],
      'Share Role Details': [
        `
        Provide a JD of the role and describe in short the details of the company. Ask the candidate if they would be keen on the role with the company.
        `,
      ],
      'Share screening questions': [
        `
        Ask questions to the candidate to assess their fitment for the role.
        `,
      ],
      'Create Reminder': [
        `
        `,
      ],
      'Schedule Screening Meeting': [''],
    };

    return stageWiseActions;
  }
}
