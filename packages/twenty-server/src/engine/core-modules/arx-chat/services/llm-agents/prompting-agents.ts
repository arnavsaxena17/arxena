import { isNonEmptyString } from '@sniptt/guards';
import { z } from 'zod';
import {
  allStatusesArray,
  CandidateNode,
  graphqlQueryToFetchProjectPrompts,
  parseCandidateFlags,
  Project,
  type ScreeningPlan,
  type WorkspaceMemberArxGraphqlNode,
} from 'twenty-shared';
import { getGreetingName } from 'twenty-shared/arx';

import { FilterCandidates } from 'src/engine/core-modules/arx-chat/services/candidate-engagement/filter-candidates';
import {
  WorkspaceMemberArxService,
  type WorkspaceCompanyProfile,
} from 'src/engine/core-modules/arx-chat/services/workspace-member-arx.service';
import { AttachmentProcessingService } from 'src/engine/core-modules/arx-chat/utils/attachment-processes';
import { StaticGraphQLService } from 'src/engine/core-modules/graphql/static-graphql.service';
import { buildLaneBrief } from 'src/engine/core-modules/recruiter-agent/utils/build-lane-brief.util';
import { buildScreeningPrompt } from 'src/engine/core-modules/recruiter-agent/utils/candidate-lane.util';
import { getCandidateLane } from 'src/engine/core-modules/recruiter-agent/utils/candidate-lane-registry.util';
import { NameProcessor } from 'src/engine/core-modules/workspace-modifications/object-apis/data/nameProcessor';
import {
  CANDIDATE_CHAT_GUARDRAILS,
  CANDIDATE_CHAT_STAGE,
  resolveCandidateChatPrompt,
  resolveProjectPrompt,
} from 'src/engine/core-modules/workspace-modifications/object-apis/data/prompts';
import { WorkspaceQueryService } from 'src/engine/core-modules/workspace-modifications/workspace-modifications.service';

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

  // Reached through the candidate-lane registry because this class is built
  // with `new`, outside Nest DI.
  private async getCandidateGuidance(
    candidate: CandidateNode,
    apiToken: string,
  ): Promise<string | null> {
    const candidateLane = getCandidateLane();

    if (!candidateLane || !candidate?.id) {
      return null;
    }

    try {
      const workspaceId =
        await this.workspaceQueryService.getWorkspaceIdFromToken(apiToken);

      return workspaceId
        ? await candidateLane.getCandidateGuidance({
            workspaceId,
            candidateId: candidate.id,
          })
        : null;
    } catch (error) {
      console.error('Error fetching the candidate guidance:', error);

      return null;
    }
  }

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

  // One prompt for the whole recruiting chat; the goal says what it is for now.
  // The sales surface keeps its own prompt.
  async getCandidateChatPrompt(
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
      firstName: getGreetingName(candidate.name),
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
          candidate_conversation_summary: this.buildTranscriptLines(
            candidate,
            12,
          ).join('\n'),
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

    const stage = CANDIDATE_CHAT_STAGE;
    const goal = parseCandidateFlags(candidate?.candidateFlags)?.goal;
    // Rendered first, as plain strings, so a placeholder in this text is never
    // re-expanded by the template pass
    const stageValues = {
      stageObjective:
        goal || this.replaceTemplateVariables(stage.objective, variables),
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

    console.log(`Generated ${stage.promptName} prompt:`, SYSTEM_PROMPT);

    return this.withLaneBrief(SYSTEM_PROMPT, candidate, candidateJob, apiToken);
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
    workspaceCompany: WorkspaceCompanyProfile;
    candidateWithProcessedName: CandidateNode;
    apiToken: string;
  }) {
    const screening = await this.getScreeningPlanForCandidate(
      candidate,
      apiToken,
    );
    const videoInterviewTemplate = await new FilterCandidates(
      this.workspaceQueryService,
      this.staticGraphQLService,
    ).getInterviewByProjectId(candidateJob.id, apiToken);
    const hiringCompanyName = candidateJob.company?.name?.trim();
    const recruiterAffiliation = workspaceCompany.companyName
      ? ` at ${workspaceCompany.companyName}`
      : '';

    return {
      candidate: candidateWithProcessedName,
      jobProfile: candidate?.project,
      workspaceMember,
      workspaceCompany,
      recruitingCompanyIntro: [
        recruiterAffiliation.endsWith('.')
          ? recruiterAffiliation
          : `${recruiterAffiliation}.`,
        workspaceCompany.summary,
      ]
        .filter(isNonEmptyString)
        .join(' '),
      hiringCompanyClause: hiringCompanyName ? ` for ${hiringCompanyName}` : '',
      candidate_conversation_summary: this.buildTranscriptSummary(candidate),
      screeningPlan: screening
        ? buildScreeningPrompt({
            plan: screening.plan,
            answeredQuestionIds: screening.answeredQuestionIds,
          })
        : 'No screening questions are set. Ask only whether the location works, then current and expected CTC, then notice period, even if the goal mentions more.',
      dayText: this.getCallAvailabilityDayText(),
      videoInterview: videoInterviewTemplate
        ? '- This role has a short recorded video interview (about 15 minutes, 3-5 general questions on experience, motivation and interests). "share_interview_link" emails the link. Send it when the conversation is ready for it, now or later with "set_reminder".'
        : '',
    };
  }

  // The last few transcript lines, for the prompts that used to be handed a
  // hardcoded "the candidate is interested" summary
  private buildTranscriptSummary(candidate: CandidateNode): string {
    const summary = this.buildTranscriptLines(candidate, 12).join('\n');

    return summary.length > 0
      ? summary
      : 'No messages have been exchanged with the candidate yet.';
  }

  private buildTranscriptLines(candidate: CandidateNode, limit = 10): string[] {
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
      .slice(-limit);
  }

  // The recruiter's saved instructions, the offered slots, the open question
  // and the screening progress, appended to the prompt
  private async withLaneBrief(
    prompt: string,
    candidate: CandidateNode,
    candidateJob: Project,
    apiToken: string,
  ): Promise<string> {
    const screening = await this.getScreeningPlanForCandidate(
      candidate,
      apiToken,
    );
    const files = await new AttachmentProcessingService(
      this.staticGraphQLService,
    ).fetchAttachmentsByTarget({ targetCandidateId: candidate.id }, apiToken);
    const brief = buildLaneBrief({
      project: candidateJob,
      candidateGuidance: await this.getCandidateGuidance(candidate, apiToken),
      candidate,
      screening: screening
        ? {
            answered: screening.answeredQuestionIds.length,
            total: screening.plan.questions.length,
          }
        : null,
      fileNames: files.map(({ name }) => name).filter(isNonEmptyString),
      transcript: this.buildTranscriptLines(candidate),
    });

    // The guardrails are appended in code, not in the stored prompt, so a
    // project with its own copy still gets the current ones
    return [prompt.trim(), CANDIDATE_CHAT_GUARDRAILS, brief]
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
}
