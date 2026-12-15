import { isNonEmptyString } from '@sniptt/guards';
import { z } from 'zod';
import {
  allStatusesArray,
  CandidateNode,
  graphqlQueryToFetchProjectPrompts,
  parseCandidateFlags,
  Project,
  type ScreeningPlan,
  statusesArray,
  type WorkspaceMemberArxGraphqlNode,
} from 'twenty-shared';

import { FilterCandidates } from 'src/engine/core-modules/arx-chat/services/candidate-engagement/filter-candidates';
import { selectLanePlaybooks } from 'src/engine/core-modules/arx-chat/services/llm-agents/lane-playbooks.util';
import { WorkspaceMemberArxService } from 'src/engine/core-modules/arx-chat/services/workspace-member-arx.service';
import { StaticGraphQLService } from 'src/engine/core-modules/graphql/static-graphql.service';
import { buildLaneBrief } from 'src/engine/core-modules/recruiter-agent/utils/build-lane-brief.util';
import { buildScreeningPrompt } from 'src/engine/core-modules/recruiter-agent/utils/candidate-lane.util';
import { getCandidateLane } from 'src/engine/core-modules/recruiter-agent/utils/candidate-lane-registry.util';
import { NameProcessor } from 'src/engine/core-modules/workspace-modifications/object-apis/data/nameProcessor';
import {
  CANDIDATE_CHAT_GUARDRAILS,
  type CandidateChatStagePrompt,
  resolveCandidateChatPrompt,
  resolveProjectPrompt,
} from 'src/engine/core-modules/workspace-modifications/object-apis/data/prompts';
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

    // The project's own questions win; the generic three are only a fallback.
    // A client-specific list used to be keyed on the project's name, which
    // meant every other client got the wrong questions and Transcom got them
    // even after the recruiter edited the project.
    questions = questionArray.length > 0 ? questionArray : hardCodedQuestions;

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

  // One builder for every recruiting stage. The stage supplies its objective,
  // instructions and first message; the template, the guardrails and the lane
  // brief are shared. The sales surface keeps its own prompt.
  async getCandidateChatPrompt(
    candidate: CandidateNode,
    candidateJob: Project,
    stage: CandidateChatStagePrompt,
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

      console.log('Generated sales prompt:', SYSTEM_PROMPT);

      return SYSTEM_PROMPT;
    }

    const variables = await this.buildCandidateChatVariables({
      candidate,
      candidateJob,
      workspaceMember,
      workspaceCompany,
      candidateWithProcessedName,
      apiToken,
    });

    // The stage half is rendered first, as plain strings, so a placeholder in
    // the stage text is never re-expanded by the template pass
    const stageValues = {
      stageObjective: this.replaceTemplateVariables(stage.objective, variables),
      stageInstructions: this.replaceTemplateVariables(
        stage.instructions,
        variables,
      ),
      firstMessage: this.replaceTemplateVariables(
        stage.firstMessage,
        variables,
      ),
      stagePromptName: stage.promptName,
    };

    const template = resolveCandidateChatPrompt(candidateJob.prompts);
    const SYSTEM_PROMPT = this.replaceTemplateVariables(template, {
      ...variables,
      ...stageValues,
    });

    const SYSTEM_PROMPT_WITH_FORMATTING = `${SYSTEM_PROMPT.trim()}

        For all WhatsApp messages, put each logical sentence or paragraph on its own line. Use a blank line between the greeting, introduction, role pitch, and call-to-action. Never send one long single-line wall of text.`;

    console.log(
      `Generated ${stage.promptName} prompt:`,
      SYSTEM_PROMPT_WITH_FORMATTING,
    );

    return this.withLaneBrief(
      SYSTEM_PROMPT_WITH_FORMATTING,
      candidate,
      candidateJob,
      apiToken,
      stage.promptName,
    );
  }

  // Everything the template and the stage text can reference. Built once so the
  // two passes see the same values.
  private async buildCandidateChatVariables({
    candidate,
    candidateJob,
    workspaceMember,
    workspaceCompany,
    candidateWithProcessedName,
    apiToken,
  }: {
    candidate: CandidateNode;
    candidateJob: Project;
    workspaceMember: WorkspaceMemberArxGraphqlNode;
    workspaceCompany: { companyName?: string | null; summary?: string | null };
    candidateWithProcessedName: CandidateNode;
    apiToken: string;
  }) {
    const questionArray = await this.getQuestionsToAsk(
      candidate,
      candidateJob,
      apiToken,
    );
    const filteredQuestionArray = questionArray.filter(
      (question) => !question.toLowerCase().includes('aadhaar'),
    );
    const formattedQuestions =
      '\t' +
      filteredQuestionArray
        .map((question, index) => `${index + 1}. ${question}`)
        .join('\n\t');

    // A screening plan asks one question per message; the flat list keeps the
    // old single-message behaviour
    const screeningPlan = await this.getScreeningPlanForCandidate(
      candidate,
      apiToken,
    );
    const mannerOfAskingQuestions = screeningPlan
      ? 'Ask these questions one at a time, in order, one per message. Wait for the answer before the next.'
      : 'Ask these questions in a single message and ask the candidate to answer each of them.';

    const flags = parseCandidateFlags(candidate?.candidateFlags) ?? {};
    const round = flags.interviewRound ?? null;
    const booked = flags.bookedSlot ?? null;
    const offeredSlots = (round?.slots ?? [])
      .map((slot) => `${slot.start} → ${slot.end} (${slot.timeZone})`)
      .join('\n        ');

    const videoInterviewTemplate = await new FilterCandidates(
      this.workspaceQueryService,
      this.staticGraphQLService,
    ).getInterviewByProjectId(candidateJob.id, apiToken);
    const isVideoInterviewAvailable = !!videoInterviewTemplate;

    return {
      candidate: candidateWithProcessedName,
      jobProfile: candidate?.project,
      workspaceMember,
      workspaceCompany,
      candidate_conversation_summary: this.buildTranscriptSummary(candidate),
      formattedQuestions,
      mannerOfAskingQuestions,
      screeningPlan: screeningPlan
        ? buildScreeningPrompt({
            plan: screeningPlan.plan,
            answeredQuestionIds: screeningPlan.answeredQuestionIds,
          })
        : '',
      dayText: this.getCallAvailabilityDayText(),
      meeting_type: candidateJob?.jobLocation
        ? 'In-Person meeting'
        : 'Online meeting',
      interviewLocation: candidateJob?.jobLocation ?? '',
      primary_available_slots: offeredSlots,
      secondary_available_slots: '',
      booked_slot: booked
        ? `${booked.start} → ${booked.end} (${booked.timeZone})`
        : '',
      videoInterviewNextDayInstruction: isVideoInterviewAvailable
        ? `If the candidate has indicated interest in the role and answered the screening questions, schedule the video interview link to be sent the next day: call wait_then with durationInMinutes 1440 and a directive to send the candidate their video interview link (for example "Send the candidate their video interview link and ask them to record it this week"). Do not send the link in this turn. When you are woken with that directive the next day, call share_interview_link (it creates the link if the candidate has none) and tell the candidate the link is also in their email.`
        : '',
    };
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

  // The last few transcript lines, for the prompts that used to be handed a
  // hardcoded "the candidate is interested" summary
  private buildTranscriptSummary(candidate: CandidateNode): string {
    const summary = this.buildOutreachConversationSummary(candidate);

    return summary.length > 0
      ? summary
      : 'No messages have been exchanged with the candidate yet.';
  }

  private buildTranscriptLines(candidate: CandidateNode): string[] {
    const edges = candidate.chatMessages?.edges ?? [];

    return edges
      .map((edge) => {
        const node = edge?.node;
        const message = node?.message?.trim();

        if (!isNonEmptyString(message)) {
          return null;
        }

        return `${node?.name ?? 'Message'}: ${message}`;
      })
      .filter(isNonEmptyString)
      .slice(-10);
  }

  // The recruiter's saved instructions, the offered slots, the open question
  // and the screening progress, appended to every stage prompt
  private async withLaneBrief(
    prompt: string,
    candidate: CandidateNode,
    candidateJob: Project,
    apiToken: string,
    stage?: string,
    directive?: string | null,
  ): Promise<string> {
    const screening = await this.getScreeningPlanForCandidate(
      candidate,
      apiToken,
    );
    const brief = buildLaneBrief({
      project: candidateJob,
      candidate,
      stage: stage ?? null,
      directive: directive ?? null,
      screening: screening
        ? {
            answered: screening.answeredQuestionIds.length,
            total: screening.plan.questions.length,
          }
        : null,
      transcript: this.buildTranscriptLines(candidate),
    });

    // Appended in code, not in the stored prompt, so a project that saved its
    // own copy of a stage prompt still gets the current guardrails
    const playbooks = selectLanePlaybooks(
      [
        stage ?? '',
        directive ?? '',
        ...this.buildTranscriptLines(candidate),
      ].join('\n'),
    );

    return [prompt.trim(), CANDIDATE_CHAT_GUARDRAILS, ...playbooks, brief]
      .filter((part) => part.trim().length > 0)
      .join('\n\n');
  }

  private getCallAvailabilityDayText(): 'today' | 'tomorrow' {
    const currentISTTime = new Date().toLocaleString('en-US', {
      timeZone: 'Asia/Kolkata',
    });
    const currentHour = new Date(currentISTTime).getHours();

    return currentHour < 17 ? 'today' : 'tomorrow';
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
