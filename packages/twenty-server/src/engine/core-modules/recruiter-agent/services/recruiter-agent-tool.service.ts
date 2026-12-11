import { Injectable } from '@nestjs/common';

import { type ToolSet } from 'ai';
import {
  buildCandidateConversationStatusGlossary,
  CANDIDATE_CONVERSATION_STATUS_VALUES,
  HIRING_PLAN_STAGE_LABELS,
} from 'twenty-shared/arx';
import { z } from 'zod';

import {
  CANDIDATE_CHAT_STAGES,
  CandidateLaneService,
} from 'src/engine/core-modules/recruiter-agent/services/candidate-lane.service';
import { HiringPlanService } from 'src/engine/core-modules/recruiter-agent/services/hiring-plan.service';
import { type RecruiterAgentToolName } from 'src/engine/core-modules/tool-provider/constants/recruiter-agent-tool-names.const';
import { type RecruiterAgentToolService } from 'src/engine/core-modules/tool-provider/interfaces/recruiter-agent-tool-service.interface';
import { type ToolProviderContext } from 'src/engine/core-modules/tool-provider/interfaces/tool-provider-context.type';
import { type ToolOutput } from 'src/engine/core-modules/tool/types/tool-output.type';
import { WhatsappAgentService } from 'src/engine/core-modules/whatsapp-agent/whatsapp-agent.service';

const focusProjectSchema = z.object({
  projectId: z
    .string()
    .uuid()
    .describe('The project to move the conversation to'),
});

const interviewSlotSchema = z.object({
  start: z.string().describe('ISO 8601 start, with offset'),
  end: z.string().describe('ISO 8601 end, with offset'),
  timeZone: z.string().describe('IANA zone, e.g. Asia/Kolkata'),
});

const startCandidateStageSchema = z.object({
  projectId: z.string().uuid(),
  candidateIds: z.array(z.string().uuid()).min(1).max(500),
  stage: z
    .enum(CANDIDATE_CHAT_STAGES)
    .describe(
      'startChat: first outreach and screening. startVideoInterviewChat: send the video interview. startMeetingSchedulingChat: book an interview.',
    ),
  interviewSlots: z
    .array(interviewSlotSchema)
    .optional()
    .describe(
      'For startMeetingSchedulingChat: the slots to offer. Each slot is booked by at most one candidate.',
    ),
});

const stopCandidateChatsSchema = z.object({
  projectId: z.string().uuid(),
  candidateIds: z.array(z.string().uuid()).min(1).max(500),
});

const answerCandidateQuestionSchema = z.object({
  candidateId: z.string().uuid(),
  answer: z.string().min(1).describe("The recruiter's answer, as they gave it"),
  appliesToAllCandidates: z
    .boolean()
    .describe(
      'True when the answer holds for every candidate on the project (e.g. salary range, location). It is then saved on the project.',
    ),
});

const setCandidateConversationStatusSchema = z.object({
  projectId: z.string().uuid(),
  candidateIds: z.array(z.string().uuid()).min(1).max(500),
  status: z.enum(CANDIDATE_CONVERSATION_STATUS_VALUES),
  reason: z
    .string()
    .min(1)
    .describe(
      'Why, in a few words, e.g. "recruiter says she joined elsewhere"',
    ),
});

const conversionRangeSchema = z
  .object({
    min: z.number().gt(0).max(1),
    max: z.number().gt(0).max(1),
  })
  .refine((range) => range.min <= range.max, 'min must not exceed max');

const planHiringFunnelSchema = z.object({
  projectId: z.string().uuid(),
  hires: z.number().int().min(1).max(50).default(1),
  targetDate: z
    .string()
    .optional()
    .describe(
      'ISO date the hire(s) should have joined by, if the recruiter gave one',
    ),
  rates: z
    .object({
      approached: conversionRangeSchema.describe('mapped → approached'),
      interested: conversionRangeSchema.describe(
        'approached → interested and open to the location',
      ),
      shortlisted: conversionRangeSchema.describe(
        'interested → screened, shortlist quality',
      ),
      presented: conversionRangeSchema.describe(
        'shortlisted → presented to the client',
      ),
      final_rounds: conversionRangeSchema.describe('presented → final rounds'),
      offers: conversionRangeSchema.describe('final rounds → offer made'),
      joined: conversionRangeSchema.describe('offer → joins'),
    })
    .describe('Conversion from the previous stage, as fractions (0.25 = 25%)'),
  assumptions: z
    .array(z.string())
    .min(1)
    .describe(
      'Why these rates: location, seniority, niche, relocation, market',
    ),
  agreed: z
    .boolean()
    .describe('True only once the recruiter has agreed to the plan'),
});

const getHiringPlanProgressSchema = z.object({
  projectId: z.string().uuid(),
});

const failure = (message: string, error?: unknown): ToolOutput => ({
  success: false,
  message,
  error: error instanceof Error ? error.message : (error as string | undefined),
});

// A6, D1, D2, D9. Exposed to the main agent through RecruiterAgentToolProvider.
@Injectable()
export class RecruiterAgentToolServiceImpl implements RecruiterAgentToolService {
  constructor(
    private readonly whatsappAgentService: WhatsappAgentService,
    private readonly candidateLaneService: CandidateLaneService,
    private readonly hiringPlanService: HiringPlanService,
  ) {}

  generateRecruiterAgentTools(context: ToolProviderContext): ToolSet {
    const tools = {
      focus_project: {
        description:
          'Desk thread only: move the WhatsApp conversation to one project. Sends "Now on: <project>" to the recruiter; their next messages go to that project\'s thread. Call it once the conversation is about one project, and after creating a project from a new requirement.',
        inputSchema: focusProjectSchema,
        execute: async (input: z.infer<typeof focusProjectSchema>) => {
          if (!context.userWorkspaceId) {
            return failure('focus_project needs a recruiter context');
          }

          try {
            const result = await this.whatsappAgentService.sendProjectFocus({
              workspaceId: context.workspaceId,
              userWorkspaceId: context.userWorkspaceId,
              projectId: input.projectId,
            });

            if (!result.project) {
              return failure(result.reason ?? 'Project not found');
            }

            return {
              success: true,
              message: result.sent
                ? `Now on ${result.project.label}. The recruiter's next WhatsApp messages go to its thread.`
                : `Project thread ready for ${result.project.label}, but no WhatsApp message was sent: ${result.reason}`,
              result: {
                projectId: result.project.id,
                threadId: result.threadId,
                sent: result.sent,
              },
            };
          } catch (error) {
            return failure('focus_project failed', error);
          }
        },
      },
      start_candidate_stage: {
        description:
          'Start a candidate chat stage for some candidates of a project. Irreversible: messages go out to candidates. Only after the recruiter said yes to an ask_question that repeated back the candidates, the stage, and for interviews the dates, times and time zone.',
        inputSchema: startCandidateStageSchema,
        execute: async (input: z.infer<typeof startCandidateStageSchema>) => {
          try {
            const { started, skipped } =
              await this.candidateLaneService.startStage({
                workspaceId: context.workspaceId,
                userId: context.userId,
                projectId: input.projectId,
                candidateIds: input.candidateIds,
                stage: input.stage,
                interviewSlots: input.interviewSlots,
              });

            return {
              success: started.length > 0,
              message:
                `Queued ${input.stage} for ${started.length} candidate(s).` +
                (skipped.length > 0
                  ? ` Skipped ${skipped.length}: not on this project or failed to queue.`
                  : ''),
              result: { started, skipped },
            };
          } catch (error) {
            return failure('start_candidate_stage failed', error);
          }
        },
      },
      stop_candidate_chats: {
        description:
          'Stop the candidate chat for some candidates of a project and cancel their pending follow-ups.',
        inputSchema: stopCandidateChatsSchema,
        execute: async (input: z.infer<typeof stopCandidateChatsSchema>) => {
          try {
            const { stopped, skipped } =
              await this.candidateLaneService.stopChats({
                workspaceId: context.workspaceId,
                projectId: input.projectId,
                candidateIds: input.candidateIds,
              });

            return {
              success: stopped.length > 0,
              message: `Stopped ${stopped.length} chat(s)${skipped.length > 0 ? `; ${skipped.length} not on this project` : ''}.`,
              result: { stopped, skipped },
            };
          } catch (error) {
            return failure('stop_candidate_chats failed', error);
          }
        },
      },
      set_candidate_conversation_status: {
        description: `Correct where a candidate conversation stands (candConversationStatus) when the recruiter tells you something the chat does not show, e.g. a call happened offline or the candidate said no on the phone. The candidate chat sets these itself from the transcript; do not overwrite them on a guess. CANDIDATE_OPTED_OUT and WRONG_CONTACT also stop the chat.\n\nStatuses:\n${buildCandidateConversationStatusGlossary()}`,
        inputSchema: setCandidateConversationStatusSchema,
        execute: async (
          input: z.infer<typeof setCandidateConversationStatusSchema>,
        ) => {
          try {
            const { updated, skipped } =
              await this.candidateLaneService.setConversationStatus({
                workspaceId: context.workspaceId,
                projectId: input.projectId,
                candidateIds: input.candidateIds,
                status: input.status,
              });

            return {
              success: updated.length > 0,
              message: `Set ${input.status} on ${updated.length} candidate(s)${skipped.length > 0 ? `; ${skipped.length} not on this project` : ''}.`,
              result: { updated, skipped, reason: input.reason },
            };
          } catch (error) {
            return failure('set_candidate_conversation_status failed', error);
          }
        },
      },
      plan_hiring_funnel: {
        description:
          'Work out how many candidates each stage needs to close the role, from the conversion rates you chose with the hiring-funnel skill, and save the plan on the project. Does the arithmetic for you; never compute the counts yourself. Save with agreed=false to propose, agreed=true once the recruiter agrees.',
        inputSchema: planHiringFunnelSchema,
        execute: async (input: z.infer<typeof planHiringFunnelSchema>) => {
          try {
            const existing = await this.hiringPlanService.getPlan(
              context.workspaceId,
              input.projectId,
            );
            const hiringPlan = {
              ...this.hiringPlanService.buildPlan({
                hires: input.hires,
                rates: input.rates,
                assumptions: input.assumptions,
                targetDate: input.targetDate,
                existing,
              }),
              status: input.agreed
                ? ('agreed' as const)
                : ('proposed' as const),
            };

            await this.hiringPlanService.savePlan({
              workspaceId: context.workspaceId,
              projectId: input.projectId,
              hiringPlan,
            });

            return {
              success: true,
              message: `Hiring plan ${hiringPlan.status} for ${input.hires} hire(s).`,
              result: {
                status: hiringPlan.status,
                stages: hiringPlan.stages.map((stage) => ({
                  stage: HIRING_PLAN_STAGE_LABELS[stage.key],
                  count:
                    stage.targetMin === stage.targetMax
                      ? `${stage.targetMin}`
                      : `${stage.targetMin}–${stage.targetMax}`,
                  conversion:
                    stage.conversionMin === null
                      ? null
                      : `${Math.round(stage.conversionMin * 100)}–${Math.round((stage.conversionMax ?? stage.conversionMin) * 100)}%`,
                })),
              },
            };
          } catch (error) {
            return failure('plan_hiring_funnel failed', error);
          }
        },
      },
      get_hiring_plan_progress: {
        description:
          "Compare a project's saved hiring plan with where its candidates actually are, stage by stage (counted from conversation and pipeline statuses). Use it to decide whether to propose another sourcing wave.",
        inputSchema: getHiringPlanProgressSchema,
        execute: async (input: z.infer<typeof getHiringPlanProgressSchema>) => {
          try {
            const progress = await this.hiringPlanService.getProgress(
              context.workspaceId,
              input.projectId,
            );

            if (!progress.hiringPlan) {
              return {
                success: true,
                message:
                  'No hiring plan on this project yet. Build one with the hiring-funnel skill.',
                result: { actuals: progress.actuals },
              };
            }

            return {
              success: true,
              message: `Plan (${progress.hiringPlan.status}) for ${progress.hiringPlan.hires} hire(s)${progress.hiringPlan.targetDate ? ` by ${progress.hiringPlan.targetDate}` : ''}.`,
              result: {
                stages: progress.stages.map((stage) => ({
                  stage: HIRING_PLAN_STAGE_LABELS[stage.key],
                  target: `${stage.targetMin}–${stage.targetMax}`,
                  actual: stage.actual ?? 'not tracked',
                  gap: stage.gap,
                })),
                assumptions: progress.hiringPlan.assumptions,
              },
            };
          } catch (error) {
            return failure('get_hiring_plan_progress failed', error);
          }
        },
      },
      answer_candidate_question: {
        description:
          "Pass the recruiter's answer to a candidate who is waiting on a question only the recruiter or client could answer. The candidate chat relays it; never write to the candidate yourself.",
        inputSchema: answerCandidateQuestionSchema,
        execute: async (
          input: z.infer<typeof answerCandidateQuestionSchema>,
        ) => {
          try {
            const { question } = await this.candidateLaneService.answerQuestion(
              {
                workspaceId: context.workspaceId,
                userId: context.userId,
                candidateId: input.candidateId,
                answer: input.answer,
                appliesToAllCandidates: input.appliesToAllCandidates,
              },
            );

            return {
              success: true,
              message: `Answer queued for the candidate${question ? ` (question: "${question}")` : ''}.${input.appliesToAllCandidates ? ' Also saved on the project.' : ''}`,
            };
          } catch (error) {
            return failure('answer_candidate_question failed', error);
          }
        },
      },
    } satisfies Record<RecruiterAgentToolName, ToolSet[string]>;

    return tools;
  }
}
