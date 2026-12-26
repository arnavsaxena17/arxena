import { Injectable } from '@nestjs/common';

import { type ToolSet } from 'ai';
import {
  buildCandidateConversationStatusGlossary,
  CANDIDATE_CONVERSATION_STATUS_VALUES,
  computeScreeningMaxScore,
  HIRING_PLAN_STAGE_LABELS,
  MESSAGING_CHANNEL_SELECT_VALUES,
  SCREENING_PLAN_MODES,
} from 'twenty-shared/arx';
import { z } from 'zod';

import { ClientOutboundService } from 'src/engine/core-modules/client-agent/services/client-outbound.service';
import { DocumentSharingService } from 'src/engine/core-modules/recruiter-agent/services/document-sharing.service';
import {
  CANDIDATE_CHAT_STAGE_ALIASES,
  CandidateLaneService,
} from 'src/engine/core-modules/recruiter-agent/services/candidate-lane.service';
import { CandidateFitmentService } from 'src/engine/core-modules/recruiter-agent/services/candidate-fitment.service';
import { HiringPlanService } from 'src/engine/core-modules/recruiter-agent/services/hiring-plan.service';
import { RecruiterJobStatusService } from 'src/engine/core-modules/recruiter-agent/services/recruiter-job-status.service';
import { ReminderService } from 'src/engine/core-modules/recruiter-agent/services/reminder.service';
import { ScreeningPlanService } from 'src/engine/core-modules/recruiter-agent/services/screening-plan.service';
import { CompanyDetailsLookupService } from 'src/engine/core-modules/service-agreement/services/company-details-lookup.service';
import { ServiceAgreementService } from 'src/engine/core-modules/service-agreement/services/service-agreement.service';
import {
  agreementDeliveryShape,
  agreementDetailsShape,
  describeAgreementDelivery,
  findCompanyDetails,
  findCompanyDetailsSchema,
  runAgreementTool,
} from 'src/engine/core-modules/service-agreement/utils/build-client-agreement-tools.util';
import { type RecruiterAgentToolName } from 'src/engine/core-modules/tool-provider/constants/recruiter-agent-tool-names.const';
import { type RecruiterAgentToolService } from 'src/engine/core-modules/tool-provider/interfaces/recruiter-agent-tool-service.interface';
import { type ToolProviderContext } from 'src/engine/core-modules/tool-provider/interfaces/tool-provider-context.type';
import {
  getJobStatusSchema,
  toJobStatusOutput,
} from 'src/engine/core-modules/recruiter-agent/utils/job-status-tool.util';
import { resolveReminderTime } from 'src/engine/core-modules/recruiter-agent/utils/reminder-time.util';
import { type ToolOutput } from 'src/engine/core-modules/tool/types/tool-output.type';
import { WhatsappAgentService } from 'src/engine/core-modules/whatsapp-agent/whatsapp-agent.service';

const messageClientSchema = z.object({
  projectId: z
    .string()
    .uuid()
    .optional()
    .describe('The role it is about; leave out only for a new role'),
  clientContactId: z.string().uuid(),
  instruction: z
    .string()
    .min(1)
    .describe(
      'What to tell or ask the client and why, in your own words. The client chat writes the message.',
    ),
  candidateIds: z
    .array(z.string().uuid())
    .max(50)
    .optional()
    .describe(
      'Candidates to share with the client in this message. Only ones the recruiter approved: the client can see them from then on.',
    ),
});

const getClientProjectStateSchema = z.object({
  projectId: z.string().uuid(),
  clientContactId: z.string().uuid(),
});

const shareDocumentSchema = z.object({
  fileId: z
    .string()
    .min(1)
    .describe('The AgentChat fileId of the document to share'),
  name: z.string().min(1).describe('Document name, e.g. "Offer Letter"'),
  fileCategory: z
    .enum([
      'TEXT_DOCUMENT',
      'SPREADSHEET',
      'PRESENTATION',
      'IMAGE',
      'AUDIO',
      'VIDEO',
      'ARCHIVE',
      'OTHER',
    ])
    .optional(),
  candidateId: z.string().uuid().optional(),
  projectId: z.string().uuid().optional(),
  clientContactId: z.string().uuid().optional(),
  personId: z.string().uuid().optional(),
  sendTo: z
    .enum(['candidate', 'client', 'none'])
    .describe(
      'candidate: send to the candidate through the candidate lane. client: send to the client through the client lane. none: only tag it for later retrieval.',
    ),
  caption: z.string().optional(),
});

const listDocumentsSchema = z.object({
  candidateId: z.string().uuid().optional(),
  projectId: z.string().uuid().optional(),
  clientContactId: z.string().uuid().optional(),
});

const recordCandidateStageSchema = z.object({
  candidateId: z.string().uuid(),
  stage: z
    .enum(['screening', 'interview', 'offer', 'joining'])
    .describe('The process stage to record data for'),
  data: z
    .record(z.string(), z.unknown())
    .describe('Stage data, e.g. offer terms, joining date, signed copy'),
});

const notifyRecruiterSchema = z.object({
  text: z
    .string()
    .min(1)
    .describe('One short line to send the recruiter on WhatsApp'),
  projectId: z
    .string()
    .uuid()
    .optional()
    .describe('Project thread to send on; omit for the project of this chat'),
});

const readAttachmentTextSchema = z.object({
  fileId: z
    .string()
    .min(1)
    .describe(
      'The AgentChat fileId from the "[Attached file: ... fileId=...]" line',
    ),
  fileName: z
    .string()
    .optional()
    .describe('The file name, used to pick the extractor (pdf, docx, txt, md)'),
});

const closePositionSchema = z.object({
  projectId: z.string().uuid().describe('The project to close'),
  outcome: z
    .enum(['FILLED', 'CLOSED'])
    .describe(
      'FILLED when a candidate joined; CLOSED when the job ended without a hire',
    ),
});

const setCandidateGuidanceSchema = z.object({
  projectId: z.string().uuid().describe('The project'),
  guidance: z
    .string()
    .min(1)
    .describe(
      'The full text the candidate chat will follow, replacing what is saved. Leave out internal limits and judgements, such as the maximum salary.',
    ),
  approved: z
    .boolean()
    .describe('True only after the recruiter approved this exact text'),
});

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
    .enum(CANDIDATE_CHAT_STAGE_ALIASES)
    .describe(
      'startChat: first outreach, screening, and the video interview link. startMeetingSchedulingChat: book an interview. startVideoInterviewChat is retired and treated as startChat.',
    ),
  interviewSlots: z
    .array(interviewSlotSchema)
    .optional()
    .describe(
      'For startMeetingSchedulingChat: the slots to offer. Each slot is booked by at most one candidate.',
    ),
  interviewWith: z
    .enum(['recruiter', 'client'])
    .optional()
    .describe(
      'For startMeetingSchedulingChat: who the interview is with. It is kept on the booked slot.',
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
      'Why, in detail: every reason involved, who said it and when, and any figures or facts behind it. For a closing status this is saved on the candidate as the rejection reason.',
    ),
});

const setCandidateMessagingChannelSchema = z.object({
  projectId: z.string().uuid(),
  candidateIds: z.array(z.string().uuid()).min(1).max(500),
  channel: z
    .enum(MESSAGING_CHANNEL_SELECT_VALUES)
    .describe(
      'The channel the candidate chat sends on: WHATSAPP_UNIPILE, WHATSAPP_OFFICIAL, LINKEDIN_INMAIL, LINKEDIN_CONNECT, COMMENT or EMAIL.',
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

const generateScreeningPlanSchema = z.object({
  projectId: z.string().uuid(),
  mode: z
    .enum(SCREENING_PLAN_MODES)
    .describe(
      'static: the recruiter writes the questions. per_project: one plan for every candidate on the role. per_candidate: personalised from each CV, for senior or niche roles.',
    ),
  cvSummary: z
    .string()
    .optional()
    .describe(
      'per_candidate only: the CV summary to personalise from. Omit to use the candidate record.',
    ),
});

const rescoreCandidatesSchema = z.object({
  projectId: z.string().uuid(),
  candidateIds: z
    .array(z.string().uuid())
    .min(1)
    .max(500)
    .describe('The candidates to re-score'),
  stage: z
    .enum(['cv', 'conversation', 'client_feedback'])
    .default('conversation')
    .describe(
      'conversation: score the screening answers the candidate gave in chat (free, deterministic). cv: score the CV/profile against the project rubric. client_feedback: score what the client said after a CV was sent.',
    ),
});

const getCandidateLaneStateSchema = z.object({
  candidateId: z.string().uuid(),
});

const getLaneTurnStatusSchema = z.object({
  candidateId: z.string().uuid(),
  turnId: z.string().min(1),
});

const setReminderSchema = z.object({
  note: z
    .string()
    .min(1)
    .optional()
    .describe(
      'What to do then and why, with the facts you will need. Required for a new reminder.',
    ),
  inMinutes: z
    .number()
    .positive()
    .optional()
    .describe('Minutes from now. Give this or at.'),
  at: z
    .string()
    .optional()
    .describe('ISO 8601 time with offset, e.g. 2027-01-05T10:00:00+05:30'),
  who: z
    .enum(['me', 'candidate_chat'])
    .default('me')
    .describe(
      'me: you are woken in the project chat. candidate_chat: the candidate chat carries out the note itself; needs candidateId. It keeps one of these per candidate, and a new one replaces it.',
    ),
  projectId: z
    .string()
    .uuid()
    .optional()
    .describe('Leave out for the project of this chat'),
  candidateId: z.string().uuid().optional(),
  clientContactId: z.string().uuid().optional(),
  reminderId: z
    .string()
    .uuid()
    .optional()
    .describe('An existing reminder (its taskId), to move, reword or close it'),
  isDone: z
    .boolean()
    .optional()
    .describe('True closes the reminder given in reminderId'),
});

const sendCandidateInstructionSchema = z.object({
  candidateId: z.string().uuid(),
  instruction: z
    .string()
    .min(1)
    .describe(
      'What the candidate chat should say or do now, in your own words (e.g. "Tell him the client moved the interview to Monday 11am").',
    ),
});

const resumeCandidateChatSchema = z.object({
  candidateId: z.string().uuid(),
  instruction: z
    .string()
    .optional()
    .describe(
      'What to say when the chat resumes. Omit to let the chat pick up where it left off.',
    ),
});

const cancelCandidateStageSchema = z.object({
  candidateId: z.string().uuid(),
  reason: z.string().min(1).describe('Why the stage is being cancelled'),
});

const generateAgreementSchema = z.object(agreementDetailsShape);

const sendAgreementSchema = z.object({
  ...agreementDetailsShape,
  ...agreementDeliveryShape,
  clientContactId: z.string().uuid(),
  projectId: z.string().uuid().optional(),
  approved: z
    .boolean()
    .describe(
      'True only after the recruiter approved sending the agreement to this client',
    ),
});

const setAgreementStatusSchema = z.object({
  clientContactId: z.string().uuid(),
  status: z
    .enum(['SIGNED', 'WAIVED', 'NOT_SENT'])
    .describe('Only what the recruiter said, never your own conclusion'),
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
    private readonly candidateFitmentService: CandidateFitmentService,
    private readonly hiringPlanService: HiringPlanService,
    private readonly screeningPlanService: ScreeningPlanService,
    private readonly clientOutboundService: ClientOutboundService,
    private readonly documentSharingService: DocumentSharingService,
    private readonly recruiterJobStatusService: RecruiterJobStatusService,
    private readonly serviceAgreementService: ServiceAgreementService,
    private readonly companyDetailsLookupService: CompanyDetailsLookupService,
    private readonly reminderService: ReminderService,
  ) {}

  private async setReminder(
    context: ToolProviderContext,
    input: z.infer<typeof setReminderSchema>,
  ): Promise<ToolOutput> {
    const { workspaceId } = context;
    const { note, reminderId, candidateId, isDone } = input;
    const hasTime = input.at !== undefined || input.inMinutes !== undefined;

    if (reminderId && isDone) {
      await this.reminderService.updateReminder({
        workspaceId,
        reminderId,
        note,
        isDone,
      });

      return { success: true, message: 'Reminder closed.' };
    }

    if (isDone) {
      return failure('Closing a reminder needs its reminderId');
    }

    if (reminderId && !hasTime) {
      return failure('Give the new time in inMinutes or at');
    }

    const time = resolveReminderTime(input);

    if ('error' in time) {
      return failure(time.error);
    }

    const at = time.at.toISOString();

    if (reminderId) {
      await this.reminderService.updateReminder({
        workspaceId,
        reminderId,
        at: time.at,
        note,
      });

      return {
        success: true,
        message: `Reminder moved to ${at}.`,
        result: { reminderId, at },
      };
    }

    if (!note) {
      return failure('A new reminder needs a note');
    }

    if (input.who === 'candidate_chat') {
      if (!candidateId) {
        return failure('candidate_chat needs a candidateId');
      }

      await this.candidateLaneService.scheduleAction({
        workspaceId,
        candidateId,
        at,
        directive: note,
      });

      return {
        success: true,
        message: `Set for ${at}. The candidate chat will do it then.`,
        result: { at },
      };
    }

    const created = await this.reminderService.setReminder({
      workspaceId,
      at: time.at,
      note,
      setBy: 'main_agent',
      recruiterMemberId: context.actorContext?.workspaceMemberId,
      projectId: input.projectId ?? context.projectId,
      candidateId,
      clientContactId: input.clientContactId,
    });

    return {
      success: true,
      message: `Reminder set for ${at}.`,
      result: { ...created, at },
    };
  }

  generateRecruiterAgentTools(context: ToolProviderContext): ToolSet {
    const tools = {
      get_job_status: {
        description:
          'Everything about where one job stands, in one call: funnel, plan versus actual, sourcing and spend, shared candidates, open questions, interviews, notes and open tasks. Use it for any "what\'s the status" question instead of reading each part. Pass the job as the recruiter named it, or nothing for the current project.',
        inputSchema: getJobStatusSchema,
        execute: async (input: z.infer<typeof getJobStatusSchema>) => {
          try {
            return toJobStatusOutput(
              await this.recruiterJobStatusService.getStatus({
                workspaceId: context.workspaceId,
                job: input.job,
                projectId: input.projectId,
                threadProjectId: context.projectId,
              }),
            );
          } catch (error) {
            return failure('get_job_status failed', error);
          }
        },
      },
      set_candidate_guidance: {
        description:
          'Save what the candidate chat may tell candidates about a role. The candidate chat never sees specificCriteria or talentConsiderations, so draft guidance from them, show it to the recruiter with ask_question, and call this with approved=true only after they agree.',
        inputSchema: setCandidateGuidanceSchema,
        execute: async (input: z.infer<typeof setCandidateGuidanceSchema>) => {
          if (!input.approved) {
            return failure(
              'Not saved. Show the recruiter this text and call again once they approve it.',
            );
          }

          try {
            const saved = await this.candidateLaneService.setCandidateGuidance({
              workspaceId: context.workspaceId,
              projectId: input.projectId,
              guidance: input.guidance,
            });

            return saved
              ? {
                  success: true,
                  message: 'Candidate guidance saved.',
                  result: { projectId: input.projectId },
                }
              : failure('Project not found');
          } catch (error) {
            return failure('set_candidate_guidance failed', error);
          }
        },
      },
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
            const { started, skipped, rejected } =
              await this.candidateLaneService.startStage({
                workspaceId: context.workspaceId,
                userId: context.userId,
                projectId: input.projectId,
                candidateIds: input.candidateIds,
                stage: input.stage,
                interviewSlots: input.interviewSlots,
                interviewWith: input.interviewWith,
              });

            return {
              success: started.length > 0,
              message:
                `Queued ${input.stage} for ${started.length} candidate(s).` +
                (skipped.length > 0
                  ? ` Skipped ${skipped.length}: not on this project or failed to queue.`
                  : '') +
                (rejected.length > 0
                  ? ` Refused ${rejected.length}: the chat is stopped or the conversation is closed.`
                  : '') +
                (started.length > 0
                  ? ' Queued is not sent: check a candidate with get_lane_turn_status before telling the recruiter it went out.'
                  : ''),
              result: { started, skipped, rejected },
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
        description: `Correct where a candidate conversation stands (candConversationStatus) when the recruiter tells you something the chat does not show, e.g. a call happened offline or the candidate said no on the phone. The candidate chat sets these itself as it talks; do not overwrite them on a guess. CANDIDATE_OPTED_OUT and WRONG_CONTACT also stop the chat.\n\nStatuses:\n${buildCandidateConversationStatusGlossary()}`,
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
                rejectionReason: input.reason,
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
      set_candidate_messaging_channel: {
        description:
          'Switch the channel a candidate chat sends on (the candidate\'s messagingChannel field). Use it when the recruiter asks to try another channel, e.g. "send it on WhatsApp official" → WHATSAPP_OFFICIAL. The next start_candidate_stage goes out on the new channel; this does not send anything itself.',
        inputSchema: setCandidateMessagingChannelSchema,
        execute: async (
          input: z.infer<typeof setCandidateMessagingChannelSchema>,
        ) => {
          try {
            const { updated, skipped } =
              await this.candidateLaneService.setMessagingChannel({
                workspaceId: context.workspaceId,
                projectId: input.projectId,
                candidateIds: input.candidateIds,
                channel: input.channel,
              });

            return {
              success: updated.length > 0,
              message: `Set messagingChannel to ${input.channel} on ${updated.length} candidate(s)${skipped.length > 0 ? `; ${skipped.length} not on this project` : ''}. Start the stage again to send on the new channel.`,
              result: { updated, skipped, channel: input.channel },
            };
          } catch (error) {
            return failure('set_candidate_messaging_channel failed', error);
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
            const { question, turnId } =
              await this.candidateLaneService.answerQuestion({
                workspaceId: context.workspaceId,
                userId: context.userId,
                candidateId: input.candidateId,
                answer: input.answer,
                appliesToAllCandidates: input.appliesToAllCandidates,
              });

            return {
              success: true,
              message: `Answer queued for the candidate${question ? ` (question: "${question}")` : ''}.${input.appliesToAllCandidates ? ' Also saved on the project.' : ''} Turn ${turnId} is queued; check it with get_lane_turn_status before telling the recruiter it went out.`,
              result: { turnId },
            };
          } catch (error) {
            return failure('answer_candidate_question failed', error);
          }
        },
      },
      generate_screening_plan: {
        description:
          'Write the screening questions for a role: the research (what success looks like, the capabilities that predict it, where candidates usually fail), 6–8 questions with what each tests, a strong answer, red flags and a weight, and a 0–2 scoring rubric with the total needed to move to a call. Saves the plan on the project and makes it the list the candidate chat asks. Ask the recruiter which mode they want when the role is unusual: per_candidate for senior or niche roles, per_project for volume roles.',
        inputSchema: generateScreeningPlanSchema,
        execute: async (input: z.infer<typeof generateScreeningPlanSchema>) => {
          try {
            const plan = await this.screeningPlanService.generatePlan({
              workspaceId: context.workspaceId,
              projectId: input.projectId,
              mode: input.mode,
              cvSummary: input.cvSummary,
            });

            return {
              success: true,
              message: `Screening plan saved: ${plan.questions.length} questions, pass at ${plan.rubric.passScore} of ${computeScreeningMaxScore(plan)}. The candidate chat now asks these in order.`,
              result: {
                mode: plan.mode,
                successDefinition: plan.successDefinition,
                capabilities: plan.capabilities,
                assumptions: plan.assumptions,
                questions: plan.questions.map((question) => ({
                  kind: question.kind,
                  text: question.text,
                  tests: question.tests,
                  weight: question.weight,
                })),
                rubric: plan.rubric,
              },
            };
          } catch (error) {
            return failure('generate_screening_plan failed', error);
          }
        },
      },
      rescore_candidates_from_screening: {
        description:
          'Re-score candidates on the evidence we now hold and write it back as their fitment. The score the shortlist ranks on is taken from the sourcing profile at enrollment; this replaces it with the conversation score once the candidate has answered the screening questions, or with a fresh CV/profile score. Use it after a requirement change, when screening completes, when a CV arrives, or when a candidate reschedules or declines. A re-score can move either way: a candidate who was unknown can pass, and one who passed can fail. A candidate with no evidence is skipped, not failed, and keeps the score they had. The score, outcome and reason are computed in code; never state a score yourself.',
        inputSchema: rescoreCandidatesSchema,
        execute: async (input: z.infer<typeof rescoreCandidatesSchema>) => {
          try {
            const rescored: Array<{
              candidateId: string;
              outcome: string;
              score: number;
              stage: string;
            }> = [];
            const skipped: Array<{ candidateId: string; reason: string }> = [];

            for (const candidateId of input.candidateIds) {
              const result =
                await this.candidateFitmentService.rescoreCandidate({
                  workspaceId: context.workspaceId,
                  projectId: input.projectId,
                  candidateId,
                  stage: input.stage,
                });

              if (!result.scored || !result.next) {
                skipped.push({
                  candidateId,
                  reason: result.reason ?? 'no_evidence',
                });
                continue;
              }

              rescored.push({
                candidateId,
                outcome: result.next.outcome,
                score: result.next.score,
                stage: result.stage ?? input.stage,
              });
            }

            return {
              success: rescored.length > 0,
              message:
                `Re-scored ${rescored.length} candidate(s) at the ${input.stage} stage.` +
                (skipped.length > 0
                  ? ` Skipped ${skipped.length}: no evidence yet, so their previous score stands.`
                  : ''),
              result: { rescored, skipped },
            };
          } catch (error) {
            return failure('rescore_candidates_from_screening failed', error);
          }
        },
      },
      get_candidate_lane_state: {
        description:
          "Read where one candidate's chat stands, in one call: the conversation status and who set it (the candidate chat, the system or the recruiter), whether the chat is stopped, the current stage, any open question for the recruiter, the booked interview slot, the pending follow-ups, the lane turns you asked for, and how far the screening has got. Use it before acting on a candidate, and instead of reading the transcript to guess.",
        inputSchema: getCandidateLaneStateSchema,
        execute: async (input: z.infer<typeof getCandidateLaneStateSchema>) => {
          try {
            const state = await this.candidateLaneService.getLaneState({
              workspaceId: context.workspaceId,
              candidateId: input.candidateId,
            });

            if (!state) {
              return failure('Candidate not found');
            }

            return {
              success: true,
              message: `${state.name ?? 'Candidate'} is "${state.status ?? 'no status'}"${state.statusSource ? ` (set by ${state.statusSource})` : ''}${state.stopChat ? ', chat stopped' : ''}${state.awaitingHuman ? ', waiting on the recruiter' : ''}${state.bookedSlot ? `, interview ${state.bookedSlot.start}` : ''}.`,
              result: state,
            };
          } catch (error) {
            return failure('get_candidate_lane_state failed', error);
          }
        },
      },
      get_lane_turn_status: {
        description:
          'Check what became of a lane turn you asked for: queued, sent, or failed with the reason. Messages we start wait from 23:00 to 07:00 where the candidate is; replies to a candidate who writes do not. `start_candidate_stage`, `answer_candidate_question`, `send_candidate_instruction` and `resume_candidate_chat` return a turnId; use this when you need to know whether the candidate actually got the message before telling the recruiter it went out.',
        inputSchema: getLaneTurnStatusSchema,
        execute: async (input: z.infer<typeof getLaneTurnStatusSchema>) => {
          try {
            const turn = await this.candidateLaneService.getLaneTurnStatus({
              workspaceId: context.workspaceId,
              candidateId: input.candidateId,
              turnId: input.turnId,
            });

            if (!turn) {
              return failure('No such lane turn for this candidate');
            }

            return {
              success: true,
              message: `Turn ${turn.turnId} is ${turn.state}${turn.error ? `: ${turn.error}` : ''}${turn.state === 'queued' && turn.sendAfter ? `: it is night for the candidate, so it goes out at about ${turn.sendAfter}. Do not send it again` : ''}.`,
              result: turn,
            };
          } catch (error) {
            return failure('get_lane_turn_status failed', error);
          }
        },
      },
      send_candidate_instruction: {
        description:
          'Tell the candidate chat to say or do something now, in your own words. Use it for anything the recruiter wants passed on that is not an answer to an open question (e.g. "tell him the client moved the interview to Monday 11am"). The lane writes the message; never write to the candidate yourself.',
        inputSchema: sendCandidateInstructionSchema,
        execute: async (
          input: z.infer<typeof sendCandidateInstructionSchema>,
        ) => {
          try {
            const { turnId } = await this.candidateLaneService.sendInstruction({
              workspaceId: context.workspaceId,
              userId: context.userId,
              candidateId: input.candidateId,
              instruction: input.instruction,
            });

            return {
              success: true,
              message: `Instruction queued for the candidate chat. Turn ${turnId} is queued; check it with get_lane_turn_status before telling the recruiter it went out.`,
              result: { turnId },
            };
          } catch (error) {
            return failure('send_candidate_instruction failed', error);
          }
        },
      },
      resume_candidate_chat: {
        description:
          'Lift a stop on a candidate chat and let the lane message them again. A stop is final until the recruiter explicitly asks to restart; only call this when they do.',
        inputSchema: resumeCandidateChatSchema,
        execute: async (input: z.infer<typeof resumeCandidateChatSchema>) => {
          try {
            const { turnId } = await this.candidateLaneService.resumeChat({
              workspaceId: context.workspaceId,
              userId: context.userId,
              candidateId: input.candidateId,
              instruction: input.instruction,
            });

            return {
              success: true,
              message: `Chat resumed. Turn ${turnId} is queued; check it with get_lane_turn_status.`,
              result: { turnId },
            };
          } catch (error) {
            return failure('resume_candidate_chat failed', error);
          }
        },
      },
      cancel_candidate_stage: {
        description:
          'Cancel the stage a candidate chat is running, without stopping the chat. Use it when the recruiter changes their mind about an interview or a screening round.',
        inputSchema: cancelCandidateStageSchema,
        execute: async (input: z.infer<typeof cancelCandidateStageSchema>) => {
          try {
            const { cancelledStage } =
              await this.candidateLaneService.cancelStage({
                workspaceId: context.workspaceId,
                candidateId: input.candidateId,
                reason: input.reason,
              });

            return {
              success: cancelledStage !== null,
              message: cancelledStage
                ? `Cancelled the ${cancelledStage} stage. The chat itself is still open.`
                : 'No stage was running for this candidate.',
              result: { cancelledStage },
            };
          } catch (error) {
            return failure('cancel_candidate_stage failed', error);
          }
        },
      },
      set_reminder: {
        description:
          'Set yourself a reminder, or have the candidate chat do something later. One call: it is linked to the project and survives restarts. When it is due you are woken with a "Scheduled task:" line. Pass reminderId to move or close one instead of adding a second for the same thing.',
        inputSchema: setReminderSchema,
        execute: async (input: z.infer<typeof setReminderSchema>) => {
          try {
            return await this.setReminder(context, input);
          } catch (error) {
            return failure('The reminder was not set', error);
          }
        },
      },
      message_client: {
        description:
          'Have the client chat write to a client on WhatsApp: ask for a JD or interview times, chase feedback, a signed agreement or a reply to an email, pass on an answer, share approved candidates. It also reaches a client who has been silent for over 24 hours, as a short templated message about one thing. You never message a client directly. Waits for the message and says whether it went out; a candidate counts as shared only if it did.',
        inputSchema: messageClientSchema,
        execute: async (input: z.infer<typeof messageClientSchema>) => {
          try {
            if (input.candidateIds?.length && !input.projectId) {
              return failure('projectId is required to share candidates');
            }

            const result = await this.clientOutboundService.messageClient({
              workspaceId: context.workspaceId,
              projectId: input.projectId ?? null,
              clientContactId: input.clientContactId,
              instruction: input.instruction,
              candidateIds: input.candidateIds,
            });

            if (!result.sent) {
              return failure(result.reason);
            }

            return {
              success: true,
              message: `Sent to the client${result.shared > 0 ? `, with ${result.shared} candidate(s) shared` : ''}: "${result.text}"`,
              result: { shared: result.shared, threadId: result.threadId },
            };
          } catch (error) {
            return failure('message_client failed', error);
          }
        },
      },
      share_document: {
        description:
          'Tag a document (offer letter, CV, JD, salary slip, etc.) to a candidate, project and/or client contact so it can be retrieved later, and optionally send it through the candidate lane or the client lane. The recruiter agent never messages a candidate or client directly: sending is delegated to the lane.',
        inputSchema: shareDocumentSchema,
        execute: async (input: z.infer<typeof shareDocumentSchema>) => {
          try {
            const tagged = await this.documentSharingService.tagDocument({
              workspaceId: context.workspaceId,
              userId: context.userId,
              fileId: input.fileId,
              name: input.name,
              fileCategory: input.fileCategory,
              target: {
                candidateId: input.candidateId,
                projectId: input.projectId,
                clientContactId: input.clientContactId,
                personId: input.personId,
              },
            });

            if (!tagged) {
              return failure('Could not store the document');
            }

            if (input.sendTo === 'candidate') {
              if (!input.candidateId) {
                return failure(
                  'candidateId is required to send to a candidate',
                );
              }

              const { turnId } =
                await this.documentSharingService.sendDocumentToCandidate({
                  workspaceId: context.workspaceId,
                  userId: context.userId,
                  candidateId: input.candidateId,
                  attachmentId: tagged.attachmentId,
                  name: tagged.name,
                  caption: input.caption,
                });

              return {
                success: true,
                message: `Document "${tagged.name}" tagged and queued for the candidate lane.`,
                result: { ...tagged, turnId },
              };
            }

            if (input.sendTo === 'client') {
              if (!input.clientContactId) {
                return failure(
                  'clientContactId is required to send to a client',
                );
              }

              const result =
                await this.documentSharingService.sendDocumentToClient({
                  workspaceId: context.workspaceId,
                  projectId: input.projectId ?? null,
                  clientContactId: input.clientContactId,
                  attachmentId: tagged.attachmentId,
                  fileId: tagged.fileId,
                  fileName: tagged.name,
                  caption: input.caption,
                });

              if (!result.sent) {
                return failure(result.reason);
              }

              return {
                success: true,
                message: `Document "${tagged.name}" tagged and sent to the client.`,
                result: tagged,
              };
            }

            return {
              success: true,
              message: `Document "${tagged.name}" tagged for later retrieval.`,
              result: tagged,
            };
          } catch (error) {
            return failure('share_document failed', error);
          }
        },
      },
      list_documents: {
        description:
          'List documents tagged to a candidate, project or client contact, newest first.',
        inputSchema: listDocumentsSchema,
        execute: async (input: z.infer<typeof listDocumentsSchema>) => {
          try {
            const documents = await this.documentSharingService.listDocuments({
              workspaceId: context.workspaceId,
              userId: context.userId,
              target: {
                candidateId: input.candidateId,
                projectId: input.projectId,
                clientContactId: input.clientContactId,
              },
            });

            return {
              success: true,
              message: `${documents.length} document(s) found.`,
              result: documents,
            };
          } catch (error) {
            return failure('list_documents failed', error);
          }
        },
      },
      record_candidate_stage: {
        description:
          'Record process-stage data on a candidate (screening, interview, offer, joining) as a JSON object, e.g. offer terms, signed copy, joining date. Once the candidate has joined, record joining with { joined: true }: the hiring plan counts joins from it.',
        inputSchema: recordCandidateStageSchema,
        execute: async (input: z.infer<typeof recordCandidateStageSchema>) => {
          try {
            const ok = await this.documentSharingService.recordCandidateStage({
              workspaceId: context.workspaceId,
              userId: context.userId,
              candidateId: input.candidateId,
              stage: input.stage,
              data: input.data,
            });

            if (!ok) {
              return failure('Could not record the stage data');
            }

            return {
              success: true,
              message: `Recorded ${input.stage} data for the candidate.`,
              result: { candidateId: input.candidateId, stage: input.stage },
            };
          } catch (error) {
            return failure('record_candidate_stage failed', error);
          }
        },
      },
      notify_recruiter: {
        description:
          'Send the recruiter one short WhatsApp line on the project thread (the project of this chat when no projectId is given, else the desk thread). Use it to pre-inform about a scheduled wake-up, report back from one, or send a short progress update (what you are about to do or what you found).',
        inputSchema: notifyRecruiterSchema,
        execute: async (input: z.infer<typeof notifyRecruiterSchema>) => {
          if (!context.userWorkspaceId) {
            return failure('notify_recruiter needs a recruiter context');
          }

          try {
            const result = await this.whatsappAgentService.notifyRecruiter({
              workspaceId: context.workspaceId,
              userWorkspaceId: context.userWorkspaceId,
              projectId: input.projectId ?? context.projectId ?? null,
              text: input.text,
            });

            if (!result.sent) {
              return failure(result.reason ?? 'Could not send the message');
            }

            return {
              success: true,
              message: 'Sent the recruiter a WhatsApp message.',
              result: { threadId: result.threadId },
            };
          } catch (error) {
            return failure('notify_recruiter failed', error);
          }
        },
      },
      read_attachment_text: {
        description:
          'Extract the text of a file the recruiter sent (PDF, DOCX, TXT, MD). Use it instead of hunting for a JD parser or a browser.',
        inputSchema: readAttachmentTextSchema,
        execute: async (input: z.infer<typeof readAttachmentTextSchema>) => {
          try {
            const result = await this.documentSharingService.readAttachmentText(
              {
                workspaceId: context.workspaceId,
                fileId: input.fileId,
                fileName: input.fileName,
              },
            );

            if (!result) {
              return failure('File not found');
            }

            return {
              success: true,
              message: `Extracted ${result.text.length} characters from ${result.fileName}.`,
              result,
            };
          } catch (error) {
            return failure('read_attachment_text failed', error);
          }
        },
      },
      close_position: {
        description:
          'Close a position, either because it was filled or because the job ended. Marks the project inactive and records which. If you do not know which it was, ask the recruiter first.',
        inputSchema: closePositionSchema,
        execute: async (input: z.infer<typeof closePositionSchema>) => {
          try {
            const ok = await this.documentSharingService.closePosition({
              workspaceId: context.workspaceId,
              userId: context.userId,
              projectId: input.projectId,
              outcome: input.outcome,
            });

            if (!ok) {
              return failure('Could not close the position');
            }

            return {
              success: true,
              message:
                input.outcome === 'FILLED'
                  ? 'Position marked as filled.'
                  : 'Position closed.',
              result: { projectId: input.projectId, outcome: input.outcome },
            };
          } catch (error) {
            return failure('close_position failed', error);
          }
        },
      },
      get_client_project_state: {
        description:
          "Read a project's client-facing state: shared candidates by decision, the client's requirements, the last client message, and whether the client opted out. Never returns the recruiter pipeline or fitment internals.",
        inputSchema: getClientProjectStateSchema,
        execute: async (input: z.infer<typeof getClientProjectStateSchema>) => {
          try {
            const state =
              await this.clientOutboundService.getClientProjectState({
                workspaceId: context.workspaceId,
                projectId: input.projectId,
                clientContactId: input.clientContactId,
              });

            if (!state) {
              return failure('Project not found for this client');
            }

            return {
              success: true,
              message: `${state.label}: ${state.sharedCandidates.length} shared candidate(s)${state.optedOut ? ', client opted out' : ''}.`,
              result: state,
            };
          } catch (error) {
            return failure('get_client_project_state failed', error);
          }
        },
      },
      find_company_details: {
        description:
          "Look up a company's registered address and GST number from its registered name, for the service agreement.",
        inputSchema: findCompanyDetailsSchema,
        execute: (input: z.infer<typeof findCompanyDetailsSchema>) =>
          runAgreementTool(() =>
            findCompanyDetails(this.companyDetailsLookupService, input),
          ),
      },
      generate_service_agreement: {
        description:
          'Create the service agreement PDF for any company, from its name alone or with more details, without sending it to the client. Returns a fileId: show it to the recruiter with send_whatsapp_file.',
        inputSchema: generateAgreementSchema,
        execute: (input: z.infer<typeof generateAgreementSchema>) =>
          runAgreementTool(async () => {
            const result = await this.serviceAgreementService.generate(
              context.workspaceId,
              input,
            );

            return {
              message:
                result.missingTerms.length > 0
                  ? `Created "${result.filename}" as a draft: these terms are still blank: ${result.missingTerms.join(', ')}.`
                  : `Created "${result.filename}".`,
              result,
            };
          }),
      },
      send_service_agreement: {
        description:
          'Create the service agreement and send it to the client as a PDF, on WhatsApp, by email from the recruiter mailbox, or both. Only after the recruiter approved sending it.',
        inputSchema: sendAgreementSchema,
        execute: ({
          clientContactId,
          projectId,
          approved,
          channels,
          email,
          ...details
        }: z.infer<typeof sendAgreementSchema>) =>
          runAgreementTool(async () => {
            if (!approved) {
              throw new Error('Ask the recruiter to approve sending it first.');
            }

            const sent = await this.serviceAgreementService.send({
              scope: {
                workspaceId: context.workspaceId,
                clientContactId,
                projectId: projectId ?? null,
              },
              details,
              requestedBy: 'recruiter',
              channels,
              email,
              shouldLogMessage: true,
            });

            return {
              message: `${describeAgreementDelivery(sent)} Now ask for the signed copy with message_client, then schedule the follow-up for it as the service-agreement skill says.`,
            };
          }),
      },
      set_agreement_status: {
        description:
          "Record the recruiter's own word on a client's agreement: signed (by email or on paper, or a returned copy they checked), waived, or not sent.",
        inputSchema: setAgreementStatusSchema,
        execute: ({
          clientContactId,
          status,
        }: z.infer<typeof setAgreementStatusSchema>) =>
          runAgreementTool(async () => {
            await this.serviceAgreementService.setStatus(
              {
                workspaceId: context.workspaceId,
                clientContactId,
                projectId: null,
              },
              status === 'NOT_SENT' ? null : status,
            );

            return { message: 'Agreement status saved.' };
          }),
      },
    } satisfies Record<RecruiterAgentToolName, ToolSet[string]>;

    return tools;
  }
}
