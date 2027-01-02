import { Injectable } from '@nestjs/common';

import { type ToolSet } from 'ai';
import {
  buildCandidateConversationStatusGlossary,
  CANDIDATE_CONVERSATION_STATUS_VALUES,
  HIRING_PLAN_STAGE_LABELS,
  MESSAGING_CHANNEL_SELECT_VALUES,
} from 'twenty-shared/arx';
import { z } from 'zod';

import { CandidateShortlistService } from 'src/engine/core-modules/candidate-shortlist/services/candidate-shortlist.service';
import {
  type CandidateShortlist,
  candidateShortlistSchema,
} from 'src/engine/core-modules/candidate-shortlist/types/candidate-shortlist.type';
import { ClientOutboundService } from 'src/engine/core-modules/client-agent/services/client-outbound.service';
import { MeteredLlmService } from 'src/engine/core-modules/metered-llm/metered-llm.service';
import { CandidateChatReaderService } from 'src/engine/core-modules/recruiter-agent/services/candidate-chat-reader.service';
import { DocumentSharingService } from 'src/engine/core-modules/recruiter-agent/services/document-sharing.service';
import { CandidateLaneService } from 'src/engine/core-modules/recruiter-agent/services/candidate-lane.service';
import { CandidateFitmentService } from 'src/engine/core-modules/recruiter-agent/services/candidate-fitment.service';
import { CandidateScreeningService } from 'src/engine/core-modules/recruiter-agent/services/candidate-screening.service';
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
import {
  askDecisionSchema,
  runAskDecision,
} from 'src/engine/core-modules/recruiter-agent/utils/ask-decision-tool.util';
import { resolveReminderTime } from 'src/engine/core-modules/recruiter-agent/utils/reminder-time.util';
import { type ToolOutput } from 'src/engine/core-modules/tool/types/tool-output.type';
import { WhatsappAgentService } from 'src/engine/core-modules/whatsapp-agent/whatsapp-agent.service';
import { DecisionsService } from 'src/engine/metadata-modules/ai/ai-decisions/services/decisions.service';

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

const saveCandidateCvSchema = z.object({
  candidateId: z.string().uuid().describe('The Candidate the CV belongs to'),
  fileId: z
    .string()
    .min(1)
    .describe('The fileId computer returned for the downloaded CV'),
  phone: z
    .string()
    .trim()
    .min(1)
    .optional()
    .describe(
      'The phone shown on the same profile, with its country code. Saved only if the Person has none',
    ),
  email: z
    .string()
    .trim()
    .min(1)
    .optional()
    .describe(
      'The email shown on the same profile. Saved only if the Person has none',
    ),
});

const readAttachmentTextSchema = z.object({
  fileId: z
    .string()
    .min(1)
    .describe(
      'The fileId from an AgentChat upload or from file[].fileId on a CRM attachment. Use the fileId, not the attachment record id.',
    ),
  fileName: z
    .string()
    .optional()
    .describe(
      'The file name, including its extension (PDF, DOC, DOCX, TXT, MD)',
    ),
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
  goal: z
    .string()
    .min(1)
    .describe(
      'What this chat should achieve now, in your own words with the facts it needs, e.g. "find out if she is open to the role and answer the questions", "send the video interview link and get it recorded", "book the client interview".',
    ),
  interviewSlots: z
    .array(interviewSlotSchema)
    .optional()
    .describe(
      'The times to offer, when the goal is to book an interview. Each is booked by at most one candidate.',
    ),
  interviewWith: z
    .enum(['recruiter', 'client'])
    .optional()
    .describe('Who the interview is with. It is kept on the booked slot.'),
});

const stopCandidateChatsSchema = z.object({
  projectId: z.string().uuid(),
  candidateIds: z.array(z.string().uuid()).min(1).max(500),
});

const messageCandidateChatSchema = z.object({
  candidateId: z.string().uuid(),
  instruction: z
    .string()
    .min(1)
    .describe('What to say or do, with the facts, in your own words'),
  answersOpenQuestion: z
    .boolean()
    .default(false)
    .describe(
      'True when this answers the question the candidate is waiting on',
    ),
  appliesToAllCandidates: z
    .boolean()
    .default(false)
    .describe(
      'True when the recruiter wants every candidate on the project to be told this if they ask. It is then saved on the project.',
    ),
  resumeStoppedChat: z
    .boolean()
    .default(false)
    .describe(
      'True only when the recruiter explicitly asked to restart this stopped chat. It never reopens someone who opted out.',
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
  candidateId: z
    .string()
    .uuid()
    .optional()
    .describe(
      "Give it to write questions for this candidate alone, e.g. from their CV. Leave it out for the role's list.",
    ),
  successDefinition: z
    .string()
    .optional()
    .describe('What success in this role looks like'),
  questions: z
    .array(
      z.object({
        text: z
          .string()
          .min(1)
          .describe('One question, answerable by text in under two minutes'),
        tests: z
          .string()
          .optional()
          .describe('What it tests and what a good answer shows'),
        disqualifyingAnswer: z
          .string()
          .optional()
          .describe(
            'The answer that rules the candidate out, only when the recruiter would really reject on it',
          ),
      }),
    )
    .min(1)
    .max(20)
    .describe('The whole list, in the order to ask. It replaces the old one.'),
  disqualifiers: z
    .array(z.string())
    .optional()
    .describe('Facts that rule someone out whichever question brings them up'),
});

const rescoreCandidatesSchema = z.object({
  projectId: z.string().uuid(),
  candidateIds: z
    .array(z.string().uuid())
    .min(1)
    .max(500)
    .describe('The candidates to judge again'),
});

const getCandidateLaneStateSchema = z.object({
  candidateId: z.string().uuid(),
});

const sendCandidateChatSchema = z
  .object({
    candidateId: z
      .string()
      .uuid()
      .optional()
      .describe('The candidate id, if known'),
    name: z
      .string()
      .trim()
      .min(1)
      .optional()
      .describe('The candidate as the recruiter named them'),
  })
  .refine(({ candidateId, name }) => candidateId || name, {
    message: 'Give candidateId or name',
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
      'me: you are woken in the project chat. candidate_chat: the candidate chat carries out the note itself; needs candidateId.',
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
    .optional()
    .describe(
      "An existing reminder, to move, reword or close it: its taskId, or for a candidate chat's follow-up the reminderId in get_candidate_lane_state (give candidateId and who too)",
    ),
  isDone: z
    .boolean()
    .optional()
    .describe('True closes the reminder given in reminderId'),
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
    private readonly candidateScreeningService: CandidateScreeningService,
    private readonly clientOutboundService: ClientOutboundService,
    private readonly documentSharingService: DocumentSharingService,
    private readonly recruiterJobStatusService: RecruiterJobStatusService,
    private readonly serviceAgreementService: ServiceAgreementService,
    private readonly companyDetailsLookupService: CompanyDetailsLookupService,
    private readonly reminderService: ReminderService,
    private readonly decisionsService: DecisionsService,
    private readonly meteredLlmService: MeteredLlmService,
    private readonly candidateShortlistService: CandidateShortlistService,
    private readonly candidateChatReaderService: CandidateChatReaderService,
  ) {}

  private async setReminder(
    context: ToolProviderContext,
    input: z.infer<typeof setReminderSchema>,
  ): Promise<ToolOutput> {
    const { workspaceId } = context;
    const { note, reminderId, candidateId, isDone } = input;
    const hasTime = input.at !== undefined || input.inMinutes !== undefined;
    const isCandidateChatReminder = input.who === 'candidate_chat';

    if (isCandidateChatReminder && !candidateId) {
      return failure('candidate_chat needs a candidateId');
    }

    if (reminderId && isDone && isCandidateChatReminder && candidateId) {
      return (await this.candidateLaneService.changeWakeUp({
        workspaceId,
        candidateId,
        reminderId,
      }))
        ? { success: true, message: 'Follow-up closed.' }
        : failure('That candidate chat has no such follow-up');
    }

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
      const recruiterMemberId = context.actorContext?.workspaceMemberId;
      const openReminders = recruiterMemberId
        ? await this.reminderService.listOpenReminders({
            workspaceId,
            recruiterMemberId,
          })
        : [];

      return {
        success: false,
        message:
          openReminders.length > 0
            ? 'Closing a reminder needs its reminderId. Your open reminders are in result: call again with the id of the one you mean.'
            : 'Closing a reminder needs its reminderId, and you have no open reminders to close.',
        result: openReminders.map(({ id, title, dueAt }) => ({
          reminderId: id,
          title,
          dueAt,
        })),
      };
    }

    if (reminderId && !hasTime) {
      return failure('Give the new time in inMinutes or at');
    }

    const time = resolveReminderTime(input);

    if ('error' in time) {
      return failure(time.error);
    }

    const at = time.at.toISOString();

    if (reminderId && isCandidateChatReminder && candidateId) {
      return (await this.candidateLaneService.changeWakeUp({
        workspaceId,
        candidateId,
        reminderId,
        at: time.at,
        note,
      }))
        ? { success: true, message: `Follow-up moved to ${at}.` }
        : failure('That candidate chat has no such follow-up');
    }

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

    if (isCandidateChatReminder && candidateId) {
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
          'Give the chat of some candidates a goal: a first approach, or the next thing you want from a chat that is already going. Irreversible: messages go out to candidates. Someone who has not heard from us gets the opening message first. Only after the recruiter said yes to an ask_question that repeated back the candidates, the goal, and for interviews the dates, times and time zone.',
        inputSchema: startCandidateStageSchema,
        execute: async (input: z.infer<typeof startCandidateStageSchema>) => {
          try {
            const { started, skipped, rejected } =
              await this.candidateLaneService.startChat({
                workspaceId: context.workspaceId,
                userId: context.userId,
                ...input,
              });

            return {
              success: started.length > 0,
              message:
                `Queued for ${started.length} candidate(s).` +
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
            const { updated, skipped, optedOut } =
              await this.candidateLaneService.setConversationStatus({
                workspaceId: context.workspaceId,
                projectId: input.projectId,
                candidateIds: input.candidateIds,
                status: input.status,
                rejectionReason: input.reason,
              });

            return {
              success: updated.length > 0,
              message: `Set ${input.status} on ${updated.length} candidate(s)${skipped.length > 0 ? `; ${skipped.length} not on this project` : ''}${optedOut.length > 0 ? `; ${optedOut.length} left as opted out, which only the recruiter can lift, on the candidate record` : ''}.`,
              result: { updated, skipped, optedOut, reason: input.reason },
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
      message_candidate_chat: {
        description:
          "Tell one candidate's chat to say or do something now: pass on an answer or an update, ask for something, send a document. The chat writes the message; you never write to a candidate yourself.",
        inputSchema: messageCandidateChatSchema,
        execute: async (input: z.infer<typeof messageCandidateChatSchema>) => {
          try {
            const { question, turnId } =
              await this.candidateLaneService.messageCandidateChat({
                workspaceId: context.workspaceId,
                userId: context.userId,
                ...input,
              });

            return {
              success: true,
              message: `Queued for the candidate chat${question ? ` as the answer to "${question}"` : ''}.${input.appliesToAllCandidates ? ' Also saved on the project.' : ''} Turn ${turnId} is queued; check it with get_lane_turn_status before telling the recruiter it went out.`,
              result: { turnId },
            };
          } catch (error) {
            return failure('message_candidate_chat failed', error);
          }
        },
      },
      generate_screening_plan: {
        description:
          'Save the questions you wrote for the candidate chat to find answers to. Ask only what this role needs and what the CV or profile does not already say; as few as will settle it. Never ask about age, marital status, religion, caste, health or family plans. The chat puts them in its own words, and once all are answered one judgement reads them with the CV and profile.',
        inputSchema: generateScreeningPlanSchema,
        execute: async (input: z.infer<typeof generateScreeningPlanSchema>) => {
          try {
            const { candidateId, projectId, ...content } = input;

            if (candidateId) {
              await this.candidateScreeningService.setPlanForCandidate({
                workspaceId: context.workspaceId,
                candidateId,
                plan: this.screeningPlanService.buildPlan(content),
              });
            } else {
              await this.screeningPlanService.saveAgentPlan({
                workspaceId: context.workspaceId,
                projectId,
                ...content,
              });
            }

            return {
              success: true,
              message: `Saved ${content.questions.length} question(s) for ${candidateId ? 'this candidate' : 'the role'}. The candidate chat asks these from now on.`,
              result: { questions: content.questions },
            };
          } catch (error) {
            return failure('generate_screening_plan failed', error);
          }
        },
      },
      rescore_candidates_from_screening: {
        description:
          "Judge candidates again on everything we now hold: profile, CV and what they said in chat, against the role's requirements. Use it after a requirement changed or when new facts came up in chat; it already runs by itself when a CV is saved and once all the questions are answered. A candidate with nothing to judge is skipped and keeps the result they had. Report the outcome, score and reason as returned, never a score of your own.",
        inputSchema: rescoreCandidatesSchema,
        execute: async (input: z.infer<typeof rescoreCandidatesSchema>) => {
          try {
            const rescored: Array<{
              candidateId: string;
              outcome: string;
              score: number;
              reason: string;
            }> = [];
            const skipped: Array<{ candidateId: string; reason: string }> = [];

            for (const candidateId of input.candidateIds) {
              const result =
                await this.candidateFitmentService.rescoreCandidate({
                  workspaceId: context.workspaceId,
                  projectId: input.projectId,
                  candidateId,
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
                reason: result.next.reason,
              });
            }

            return {
              success: rescored.length > 0,
              message:
                `Judged ${rescored.length} candidate(s) again.` +
                (skipped.length > 0
                  ? ` ${skipped.length} could not be judged, so their previous result stands.`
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
          "Read where one candidate's chat stands, in one call: the conversation status with its note and who set it (the candidate chat, the system or the recruiter), whether the chat is stopped, its goal, any open question for the recruiter, the booked interview slot, the pending follow-ups, the lane turns you asked for, and how far the screening has got. Use it before acting on a candidate, and instead of reading the transcript to guess.",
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
              message: `${state.name ?? 'Candidate'} is "${state.status ?? 'no status'}"${state.statusNote ? `: ${state.statusNote}` : ''}${state.statusSource ? ` (set by ${state.statusSource})` : ''}${state.stopChat ? ', chat stopped' : ''}${state.awaitingHuman ? ', waiting on the recruiter' : ''}${state.bookedSlot ? `, interview ${state.bookedSlot.start}` : ''}.`,
              result: state,
            };
          } catch (error) {
            return failure('get_candidate_lane_state failed', error);
          }
        },
      },
      send_candidate_chat: {
        description:
          'Send the recruiter, on WhatsApp, the messages exchanged with one candidate, word for word. Use it when they ask to see a chat or conversation with a candidate. Give the candidateId if you have it, else the name: it looks on the job of this chat first, then on the others. Do not repeat the chat in your reply.',
        inputSchema: sendCandidateChatSchema,
        execute: async (input: z.infer<typeof sendCandidateChatSchema>) => {
          const { workspaceId, userWorkspaceId, projectId } = context;

          if (!userWorkspaceId) {
            return failure('send_candidate_chat needs a recruiter context');
          }

          try {
            const matches =
              await this.candidateChatReaderService.findCandidates({
                workspaceId,
                projectId,
                ...input,
              });

            if (matches.length === 0) {
              return failure(
                'No such candidate. Check the spelling with read_project_people, or ask who they mean.',
              );
            }

            if (matches.length > 1) {
              return {
                success: true,
                message:
                  'Nothing sent yet: several candidates match. Call again with the candidateId if the conversation shows which one, else ask the recruiter.',
                result: { candidates: matches },
              };
            }

            const [candidate] = matches;
            const chat = await this.candidateChatReaderService.readChat(
              workspaceId,
              candidate,
            );

            if (!chat) {
              return {
                success: true,
                message: `Nothing sent: no messages have been exchanged with ${candidate.name} yet.`,
              };
            }

            const { sent, reason } =
              await this.whatsappAgentService.notifyRecruiter({
                workspaceId,
                userWorkspaceId,
                projectId: candidate.projectId,
                text: chat,
                isTemplateAllowed: false,
              });

            return sent
              ? {
                  success: true,
                  message: `Sent the chat with ${candidate.name} to the recruiter on WhatsApp.`,
                }
              : {
                  success: false,
                  message: `Not sent on WhatsApp: ${reason}. The chat is in result: show it here if the recruiter is in the app.`,
                  result: { chat },
                };
          } catch (error) {
            return failure('send_candidate_chat failed', error);
          }
        },
      },
      get_lane_turn_status: {
        description:
          'Check what became of a lane turn you asked for: queued, sent, or failed with the reason. Messages we start wait from 23:00 to 07:00 where the candidate is; replies to a candidate who writes do not. `message_candidate_chat` returns a turnId, and get_candidate_lane_state lists the turns of start_candidate_stage; use this when you need to know whether the candidate actually got the message before telling the recruiter it went out.',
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
      cancel_candidate_stage: {
        description:
          'Call off what a candidate chat was asked to do: its goal, any message not yet sent, the offered interview times and its follow-ups. The chat still answers if the candidate writes. A booked slot stays on record.',
        inputSchema: cancelCandidateStageSchema,
        execute: async (input: z.infer<typeof cancelCandidateStageSchema>) => {
          try {
            const { isCancelled } = await this.candidateLaneService.cancelGoal({
              workspaceId: context.workspaceId,
              candidateId: input.candidateId,
              reason: input.reason,
            });

            return {
              success: isCancelled,
              message: isCancelled
                ? 'Called off. The chat still answers if the candidate writes.'
                : 'This chat had nothing pending to call off.',
              result: { isCancelled },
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
      ask_decision: {
        description:
          "Ask a fast decision model the same yes/no, choice or score questions about up to 30 things at once, e.g. which candidates need something done today. You write the facts, questions and options. Answers come with probabilities (a score gives the level, 1 being the lowest): look yourself at anything uncertain or unanswered. It only answers; it does not act, and an answer is never the recruiter's approval. Not for wording, planning or facts you have not given it.",
        inputSchema: askDecisionSchema,
        execute: async (input: z.infer<typeof askDecisionSchema>) => {
          try {
            return await runAskDecision({
              input,
              evaluate: (request) =>
                this.meteredLlmService.evaluateDecision(
                  { workspaceId: context.workspaceId, feature: 'AI_CHAT' },
                  this.decisionsService,
                  request,
                ),
            });
          } catch (error) {
            return failure('ask_decision failed', error);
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
              authContext: context.authContext,
              rolePermissionConfig: context.rolePermissionConfig,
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
      save_candidate_cv: {
        description:
          'Save a downloaded CV (PDF, DOC, DOCX) on a candidate and their linked person. Checks that it is the original file, names it, skips an identical copy and verifies the saved file. Returns the start of the CV text and the CRM contact details: compare them, and tell the recruiter about a different person, phone or email. Empty cvText means the text could not be read. Pass the phone and email from the same profile: they are saved with the CV where the Person has none, and never replace what is there. The message names any contact the person still lacks.',
        inputSchema: saveCandidateCvSchema,
        execute: async (input: z.infer<typeof saveCandidateCvSchema>) => {
          try {
            const result = await this.documentSharingService.saveCandidateCv({
              workspaceId: context.workspaceId,
              userId: context.userId,
              candidateId: input.candidateId,
              fileId: input.fileId,
              phone: input.phone,
              email: input.email,
              authContext: context.authContext,
              rolePermissionConfig: context.rolePermissionConfig,
            });

            return {
              success: true,
              message: `${
                result.alreadySaved
                  ? `The candidate already has this exact CV as "${result.name}".`
                  : `Saved "${result.name}".`
              }${
                result.missingContacts.length > 0
                  ? ` The Person still has no ${result.missingContacts.join(' or ')}${
                      result.contactErrors.length > 0
                        ? ` (${result.contactErrors.join('; ')})`
                        : ''
                    }. Read it from the open Naukri profile and save it with update_one_person; no need to save the CV again. If the profile does not show it, tell the recruiter it is missing.`
                  : ''
              }`,
              result,
            };
          } catch (error) {
            return failure('save_candidate_cv failed', error);
          }
        },
      },
      read_attachment_text: {
        description:
          'Extract text from a candidate CV, other CRM attachment, or a file uploaded to the chat (PDF, DOC, DOCX, TXT, Markdown). For a candidate CV, use list_documents to find its file ID.',
        inputSchema: readAttachmentTextSchema,
        execute: async (input: z.infer<typeof readAttachmentTextSchema>) => {
          try {
            const result = await this.documentSharingService.readAttachmentText(
              {
                workspaceId: context.workspaceId,
                authContext: context.authContext,
                rolePermissionConfig: context.rolePermissionConfig,
                fileId: input.fileId,
                fileName: input.fileName,
              },
            );

            if (!result) {
              return failure('File not found or inaccessible');
            }

            if (result.text === '') {
              return failure(
                `No text could be extracted from ${result.fileName}.`,
              );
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
      generate_shortlist: {
        description:
          "Create the candidate shortlist PDF in the house design: a cover, a comparison of everyone against the brief, then each candidate's profile. You write the content; it sends nothing. Returns a fileId for draft_email, send_whatsapp_file or share_document.",
        inputSchema: candidateShortlistSchema,
        execute: (input: CandidateShortlist) =>
          runAgreementTool(async () => {
            const result = await this.candidateShortlistService.generate(
              context.workspaceId,
              input,
            );

            return { message: `Created "${result.filename}".`, result };
          }),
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
