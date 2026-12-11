import { Injectable } from '@nestjs/common';

import { type ToolSet } from 'ai';
import {
  buildCandidateConversationStatusGlossary,
  CANDIDATE_CONVERSATION_STATUS_VALUES,
} from 'twenty-shared/arx';
import { z } from 'zod';

import {
  CANDIDATE_CHAT_STAGES,
  CandidateLaneService,
} from 'src/engine/core-modules/recruiter-agent/services/candidate-lane.service';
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
    .describe('Why, in a few words, e.g. "recruiter says she joined elsewhere"'),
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
  ) {}

  generateRecruiterAgentTools(context: ToolProviderContext): ToolSet {
    return {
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
    };
  }
}
