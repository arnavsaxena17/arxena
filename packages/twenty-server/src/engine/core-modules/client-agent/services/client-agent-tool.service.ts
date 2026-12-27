import { Injectable, Logger } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';

import { type ToolSet } from 'ai';
import { DataSource, IsNull, Not } from 'typeorm';
import { z } from 'zod';

import {
  type ActorMetadata,
  FieldActorSource,
  FileFolder,
} from 'twenty-shared/types';

import { clientProjectScopeSql } from 'src/engine/core-modules/client-agent/utils/client-project-scope.util';
import { ensureClientContactOnProject } from 'src/engine/core-modules/client-agent/utils/ensure-client-contact-on-project.util';
import { withWorkspaceRepository } from 'src/engine/core-modules/arx-chat/utils/workspace-repository.util';
import { AttachmentProcessingService } from 'src/engine/core-modules/arx-chat/utils/attachment-processes';
import { toPhoneDigits } from 'src/engine/core-modules/client-agent/utils/to-phone-digits.util';
import {
  type ClientAccess,
  ClientAccessService,
} from 'src/engine/core-modules/client-agent/services/client-access.service';
import { findDefaultRecruiterId } from 'src/engine/core-modules/client-agent/utils/find-default-recruiter-id.util';
import { ClientJobStatusService } from 'src/engine/core-modules/client-agent/services/client-job-status.service';
import { ClientLaneGuardService } from 'src/engine/core-modules/client-agent/services/client-lane-guard.service';
import { toSentFilename } from 'src/engine/core-modules/client-agent/utils/to-sent-filename.util';
import { redactCompanyNamesDeep } from 'src/engine/core-modules/client-agent/utils/redact-company-names.util';
import { FileService } from 'src/engine/core-modules/file/services/file.service';
import { StaticGraphQLService } from 'src/engine/core-modules/graphql/static-graphql.service';
import { LaneNewsService } from 'src/engine/core-modules/recruiter-agent/services/lane-news.service';
import { RecruiterApiTokenService } from 'src/engine/core-modules/recruiter-agent/services/recruiter-api-token.service';
import { ReminderService } from 'src/engine/core-modules/recruiter-agent/services/reminder.service';
import { jobLabel } from 'src/engine/core-modules/recruiter-agent/utils/job-status.util';
import {
  getJobStatusSchema,
  toJobStatusOutput,
} from 'src/engine/core-modules/recruiter-agent/utils/job-status-tool.util';
import { resolveReminderTime } from 'src/engine/core-modules/recruiter-agent/utils/reminder-time.util';
import { CompanyDetailsLookupService } from 'src/engine/core-modules/service-agreement/services/company-details-lookup.service';
import { ServiceAgreementService } from 'src/engine/core-modules/service-agreement/services/service-agreement.service';
import { type AgreementScope } from 'src/engine/core-modules/service-agreement/types/service-agreement.type';
import {
  buildClientAgreementTools,
  runAgreementTool,
} from 'src/engine/core-modules/service-agreement/utils/build-client-agreement-tools.util';
import { type ClientAgentToolName } from 'src/engine/core-modules/tool-provider/constants/client-agent-tool-names.const';
import { type ClientAgentToolService } from 'src/engine/core-modules/tool-provider/interfaces/client-agent-tool-service.interface';
import { type ToolProviderContext } from 'src/engine/core-modules/tool-provider/interfaces/tool-provider-context.type';
import { type ToolOutput } from 'src/engine/core-modules/tool/types/tool-output.type';
import { AgentMessageLogService } from 'src/engine/core-modules/whatsapp-agent/agent-message-log.service';
import { WhatsappCloudSenderService } from 'src/engine/core-modules/whatsapp-agent/whatsapp-cloud-sender.service';
import { GlobalWorkspaceOrmManager } from 'src/engine/twenty-orm/global-workspace-datasource/global-workspace-orm.manager';
import { type WorkspaceRepository } from 'src/engine/twenty-orm/repository/workspace.repository';
import { getWorkspaceSchemaName } from 'src/engine/workspace-datasource/utils/get-workspace-schema-name.util';

const failure = (message: string, error?: unknown): ToolOutput => ({
  success: false,
  message,
  error: error instanceof Error ? error.message : (error as string | undefined),
});

type ProjectRecord = {
  id: string;
  name: string | null;
  searchName: string | null;
  jobLocation: string | null;
  clientRequirements: string | null;
  clientBrief: string | null;
  recruiterId: string | null;
  isActive: boolean;
  createdBy: ActorMetadata;
  updatedBy: ActorMetadata;
};

type CandidateRecord = {
  id: string;
  name: string | null;
  projectId: string | null;
  sharedAt: Date | null;
  clientFeedback: string | null;
  clientDecision: string | null;
};

const CLIENT_ASSISTANT_ACTOR: ActorMetadata = {
  source: FieldActorSource.AGENT,
  name: 'Client assistant',
  workspaceMemberId: null,
  context: {},
};

const listShortlistedSchema = z.object({
  projectId: z.string().uuid(),
  limit: z.number().int().min(1).max(100).default(50),
});

const candidateSummarySchema = z.object({
  projectId: z.string().uuid(),
  candidateId: z.string().uuid(),
});

const shareRequirementSchema = z.object({
  projectId: z
    .string()
    .uuid()
    .optional()
    .describe('The role this adds to. Leave out for a new role'),
  title: z.string().min(1).optional().describe('Role title, for a new role'),
  location: z.string().optional(),
  requirements: z
    .string()
    .min(1)
    .describe("What the client wants, in the client's words"),
});

const attachJdSchema = z.object({
  projectId: z.string().uuid(),
  fileId: z.string().min(1).describe('The AgentChat fileId of the uploaded JD'),
  replacesExistingJd: z
    .boolean()
    .default(false)
    .describe(
      'True only when the client said this is a new version of the JD already on this project',
    ),
});

const feedbackSchema = z.object({
  projectId: z.string().uuid(),
  candidateId: z.string().uuid(),
  feedback: z.string().min(1),
  decision: z
    .enum(['PENDING', 'SHORTLISTED', 'INTERVIEW', 'OFFER', 'REJECTED'])
    .optional(),
});

const passToRecruiterSchema = z.object({
  projectId: z.string().uuid(),
  note: z
    .string()
    .min(1)
    .describe("What the client asked for or said, in the client's words"),
});

const setReminderSchema = z.object({
  note: z
    .string()
    .min(1)
    .describe('What to check or ask the client then, and what they said'),
  inMinutes: z
    .number()
    .positive()
    .optional()
    .describe('Minutes from now. Give this or at.'),
  at: z
    .string()
    .optional()
    .describe('ISO 8601 time with offset, e.g. 2027-01-05T10:00:00+05:30'),
  projectId: z
    .string()
    .uuid()
    .optional()
    .describe('The role it is about; leave out for the role of this chat'),
});

const sendFileSchema = z.object({
  fileId: z.string().min(1),
  fileName: z
    .string()
    .optional()
    .describe('The name the client sees, e.g. "Asha Rao CV"'),
  caption: z.string().optional(),
});

const recordSignedAgreementSchema = z.object({
  fileId: z
    .string()
    .min(1)
    .describe('The AgentChat fileId of the signed copy the client sent'),
  fileName: z.string().optional().describe('The file name, when shown'),
});

const AGREEMENT_SWITCH = {
  switchName: 'canShareRequirements',
  refusal:
    'This contact may not handle the agreement; ask them to go through the recruiter',
} as const;

// Which permission switch each tool needs. Counts in get_job_status stay
// available: the switch only hides who the candidates are.
const TOOL_SWITCHES: Partial<
  Record<
    ClientAgentToolName,
    {
      switchName: keyof Omit<ClientAccess, 'hiddenCompanyNames'>;
      refusal: string;
    }
  >
> = {
  list_shortlisted_candidates: {
    switchName: 'canViewShortlists',
    refusal: 'This contact may not view shortlists; share counts only',
  },
  get_candidate_summary: {
    switchName: 'canViewShortlists',
    refusal: 'This contact may not view shortlists; share counts only',
  },
  give_candidate_feedback: {
    switchName: 'canGiveFeedback',
    refusal:
      'This contact may not give feedback; ask them to go through the recruiter',
  },
  share_requirement: {
    switchName: 'canShareRequirements',
    refusal:
      'This contact may not share requirements; ask them to go through the recruiter',
  },
  attach_jd_to_project: {
    switchName: 'canShareRequirements',
    refusal:
      'This contact may not share requirements; ask them to go through the recruiter',
  },
  send_service_agreement: AGREEMENT_SWITCH,
  record_signed_agreement: AGREEMENT_SWITCH,
};

// Client-lane tools. Every tool resolves the client contact from the thread
// context and checks the project belongs to that contact before reading or
// writing. The model's projectId is never trusted on its own.
@Injectable()
export class ClientAgentToolServiceImpl implements ClientAgentToolService {
  private readonly logger = new Logger(ClientAgentToolServiceImpl.name);

  constructor(
    @InjectDataSource()
    private readonly dataSource: DataSource,
    private readonly laneNewsService: LaneNewsService,
    private readonly clientLaneGuardService: ClientLaneGuardService,
    private readonly fileService: FileService,
    private readonly whatsappCloudSenderService: WhatsappCloudSenderService,
    private readonly agentMessageLogService: AgentMessageLogService,
    private readonly clientAccessService: ClientAccessService,
    private readonly clientJobStatusService: ClientJobStatusService,
    private readonly serviceAgreementService: ServiceAgreementService,
    private readonly companyDetailsLookupService: CompanyDetailsLookupService,
    private readonly reminderService: ReminderService,
    private readonly globalWorkspaceOrmManager: GlobalWorkspaceOrmManager,
    private readonly staticGraphQLService?: StaticGraphQLService,
    private readonly recruiterApiTokenService?: RecruiterApiTokenService,
  ) {}

  // Tags a file the client lane sends or receives to the client contact and
  // project, so it can be retrieved later. Best-effort: a tagging failure must
  // not block the message.
  private async tagClientFile({
    context,
    fileId,
    name,
    fileCategory,
    projectId,
  }: {
    context: ToolProviderContext;
    fileId: string;
    name?: string;
    fileCategory?: string;
    projectId?: string | null;
  }): Promise<string | null> {
    if (!this.staticGraphQLService || !this.recruiterApiTokenService) {
      return null;
    }

    const clientContactId = this.resolveClientContactId(context);

    if (!clientContactId) {
      return null;
    }

    try {
      // System access: the client's own login has no record access
      const apiToken = await this.recruiterApiTokenService.getToken({
        workspaceId: context.workspaceId,
      });

      if (!apiToken) {
        return null;
      }

      const file = await this.fileService.getFileContentById({
        fileId,
        workspaceId: context.workspaceId,
        fileFolder: FileFolder.AgentChat,
      });

      if (!file) {
        return null;
      }

      const created = await new AttachmentProcessingService(
        this.staticGraphQLService,
      ).createAttachmentFromBuffer(
        {
          buffer: file.buffer,
          name: name?.trim() || `document-${fileId}`,
          fileCategory: fileCategory ?? 'TEXT_DOCUMENT',
          targetClientContactId: clientContactId,
          targetProjectId: projectId ?? context.projectId ?? undefined,
        },
        apiToken,
      );

      return created?.id ?? null;
    } catch (error) {
      console.log('tagClientFile failed', error);

      return null;
    }
  }

  generateClientAgentTools(context: ToolProviderContext): ToolSet {
    const tools = {
      get_job_status: {
        description:
          "Status of one of the client's jobs, open or closed: shared candidates and the client's decisions, updates meant for the client, and what is waiting on them. Use it for any \"what's the status\" question. Pass the job as the client named it, or nothing for the current one. It returns everything the client may know; do not add anything it leaves out.",
        inputSchema: getJobStatusSchema,
        execute: async (input: z.infer<typeof getJobStatusSchema>) => {
          try {
            const outcome = await this.clientJobStatusService.getStatus({
              workspaceId: context.workspaceId,
              clientContactId: this.resolveClientContactId(context),
              job: input.job,
              projectId: input.projectId,
              threadProjectId: context.projectId,
            });

            return toJobStatusOutput(outcome);
          } catch (error) {
            return failure('get_job_status failed', error);
          }
        },
      },
      list_shortlisted_candidates: {
        description:
          'List candidates the recruiter has shared with the client on a project. Only candidates shared with this client are returned.',
        inputSchema: listShortlistedSchema,
        execute: async (input: z.infer<typeof listShortlistedSchema>) => {
          try {
            const scope = await this.resolveProjectScope(
              context,
              input.projectId,
            );

            if (!scope) {
              return failure('Project not found for this client');
            }

            const rows: Array<{
              id: string;
              candidateId: string | null;
              name: string | null;
              decision: string | null;
              feedback: string | null;
            }> = await this.dataSource.query(
              `SELECT c.id, c.id AS "candidateId", c.name, c."clientDecision" AS decision, c."clientFeedback" AS feedback
               FROM "${getWorkspaceSchemaName(context.workspaceId)}"."_candidate" c
               WHERE c."projectId" = $1 AND c."deletedAt" IS NULL
                 AND c."sharedAt" IS NOT NULL
               ORDER BY c."sharedAt" DESC LIMIT $2`,
              [input.projectId, input.limit],
            );

            return {
              success: true,
              message: `${rows.length} shared candidate(s) on ${scope.label}.`,
              result: { candidates: rows },
            };
          } catch (error) {
            return failure('list_shortlisted_candidates failed', error);
          }
        },
      },
      get_candidate_summary: {
        description:
          "Client-safe summary of one shared candidate: name, current role, experience, and the client's own feedback. Never returns recruiter notes, screening answers, or fitment scores.",
        inputSchema: candidateSummarySchema,
        execute: async (input: z.infer<typeof candidateSummarySchema>) => {
          try {
            const scope = await this.resolveProjectScope(
              context,
              input.projectId,
            );

            if (!scope) {
              return failure('Project not found for this client');
            }

            const rows: Array<{
              name: string | null;
              currentJobTitle: string | null;
              currentCompany: string | null;
              yearsOfExperience: string | null;
              decision: string | null;
              feedback: string | null;
            }> = await this.dataSource.query(
              `SELECT c.name,
                      COALESCE(
                        NULLIF(person."jobTitle", ''),
                        NULLIF(c."otherFields"->>'job_title', ''),
                        NULLIF(c."otherFields"->>'linkedin_headline', '')
                      ) AS "currentJobTitle",
                      COALESCE(
                        NULLIF(person."jobCompanyName", ''),
                        NULLIF(c."otherFields"->>'job_company_name', '')
                      ) AS "currentCompany",
                      COALESCE(
                        NULLIF(c."otherFields"->>'inferred_years_experience', ''),
                        NULLIF(c."otherFields"->'experience_stats'->'totalYearsExperience'->>'years', '')
                      ) AS "yearsOfExperience",
                      c."clientDecision" AS decision, c."clientFeedback" AS feedback
               FROM "${getWorkspaceSchemaName(context.workspaceId)}"."_candidate" c
               LEFT JOIN "${getWorkspaceSchemaName(context.workspaceId)}".person person ON person.id = c."peopleId" AND person."deletedAt" IS NULL
               WHERE c."projectId" = $1 AND c.id = $2 AND c."deletedAt" IS NULL
                 AND c."sharedAt" IS NOT NULL
               LIMIT 1`,
              [input.projectId, input.candidateId],
            );

            if (!rows[0]) {
              return failure('Candidate is not shared on this project');
            }

            return {
              success: true,
              message: `Summary for ${rows[0].name ?? 'candidate'}.`,
              result: rows[0],
            };
          } catch (error) {
            return failure('get_candidate_summary failed', error);
          }
        },
      },
      share_requirement: {
        description:
          "Save what the client wants on a role: a new role (leave out projectId and give the title), or a change or addition to one (give projectId; earlier lines are kept). Every new role or JD gets its own project. The recruiter's agent is told, and the recruiter decides when sourcing starts.",
        inputSchema: shareRequirementSchema,
        execute: async (input: z.infer<typeof shareRequirementSchema>) => {
          try {
            const clientContactId = this.resolveClientContactId(context);

            if (!clientContactId) {
              return failure('No client contact in this thread');
            }

            if (input.projectId) {
              const scope = await this.resolveProjectScope(
                context,
                input.projectId,
              );

              if (!scope) {
                return failure('Project not found for this client');
              }

              await this.appendRequirement(
                context.workspaceId,
                input.projectId,
                input.requirements,
              );
              await this.tellMainAgent({
                context,
                projectId: input.projectId,
                toolName: 'share_requirement',
                text: `added to the requirement for ${scope.label}: ${input.requirements}`,
              });

              return {
                success: true,
                message: `Requirement saved on ${scope.label}.`,
                result: { projectId: input.projectId },
              };
            }

            if (!input.title) {
              return failure('A new role needs a title');
            }

            const recruiterId = await findDefaultRecruiterId(
              this.dataSource,
              context.workspaceId,
            );
            const created = await this.withRepository(
              context.workspaceId,
              'project',
              (repository: WorkspaceRepository<ProjectRecord>) =>
                repository.save({
                  name: input.title,
                  searchName: input.title,
                  jobLocation: input.location ?? null,
                  clientRequirements: input.requirements,
                  recruiterId,
                  isActive: true,
                  createdBy: CLIENT_ASSISTANT_ACTOR,
                  updatedBy: CLIENT_ASSISTANT_ACTOR,
                }),
            );
            const projectId = created.id ?? null;

            if (projectId) {
              await ensureClientContactOnProject({
                globalWorkspaceOrmManager: this.globalWorkspaceOrmManager,
                workspaceId: context.workspaceId,
                clientContactId,
                projectId,
                isMain: true,
              });
              await this.tellMainAgent({
                context,
                projectId,
                toolName: 'share_requirement',
                text: `shared a new role, ${input.title}${input.location ? ` in ${input.location}` : ''}, and this project was created for it: ${input.requirements}`,
              });
            }

            return {
              success: true,
              message: `New project created for ${input.title}. The recruiter has been notified.`,
              result: { projectId },
            };
          } catch (error) {
            return failure('share_requirement failed', error);
          }
        },
      },
      attach_jd_to_project: {
        description:
          'Attach an uploaded JD file to the project for that role. A project holds one role: for a JD about another role, create its project with share_requirement first. The fileId comes from the inbound WhatsApp attachment line.',
        inputSchema: attachJdSchema,
        execute: async (input: z.infer<typeof attachJdSchema>) => {
          try {
            const scope = await this.resolveProjectScope(
              context,
              input.projectId,
            );

            if (!scope) {
              return failure('Project not found for this client');
            }

            if (
              !input.replacesExistingJd &&
              (await this.hasJd(context.workspaceId, input.projectId))
            ) {
              return failure(
                `${scope.label} already has a JD. For a new role, create its own project with share_requirement (no projectId) and attach this file there. If the client said this is an updated JD for the same role, call again with replacesExistingJd: true.`,
              );
            }

            const attachmentId = await this.tagClientFile({
              context,
              fileId: input.fileId,
              name: 'JD',
              fileCategory: 'TEXT_DOCUMENT',
              projectId: input.projectId,
            });

            await this.appendToProject({
              workspaceId: context.workspaceId,
              projectId: input.projectId,
              fieldName: 'clientBrief',
              text: `\nJD file: ${input.fileId}${attachmentId ? ` (attachment ${attachmentId})` : ''}`,
            });

            await this.tellMainAgent({
              context,
              projectId: input.projectId,
              toolName: 'attach_jd_to_project',
              text: `${input.replacesExistingJd ? 'sent an updated JD' : 'sent the JD'} for ${scope.label} (fileId: ${input.fileId}).`,
            });

            return {
              success: true,
              message: `JD attached to ${scope.label}.`,
              result: { projectId: input.projectId, fileId: input.fileId },
            };
          } catch (error) {
            return failure('attach_jd_to_project failed', error);
          }
        },
      },
      give_candidate_feedback: {
        description:
          "Record the client's feedback and optional decision on a shared candidate.",
        inputSchema: feedbackSchema,
        execute: async (input: z.infer<typeof feedbackSchema>) => {
          try {
            const scope = await this.resolveProjectScope(
              context,
              input.projectId,
            );

            if (!scope) {
              return failure('Project not found for this client');
            }

            const candidate = await this.withRepository(
              context.workspaceId,
              'candidate',
              async (repository: WorkspaceRepository<CandidateRecord>) => {
                const shared = await repository.findOne({
                  where: {
                    id: input.candidateId,
                    projectId: input.projectId,
                    sharedAt: Not(IsNull()),
                  },
                });

                if (shared) {
                  await repository.update(shared.id, {
                    clientFeedback: input.feedback,
                    ...(input.decision
                      ? { clientDecision: input.decision }
                      : {}),
                  });
                }

                return shared;
              },
            );

            if (!candidate) {
              return failure('Candidate is not shared on this project');
            }

            await this.tellMainAgent({
              context,
              projectId: input.projectId,
              toolName: 'give_candidate_feedback',
              text: `gave feedback on ${candidate.name ?? 'a candidate'} (candidateId: ${input.candidateId}) for ${scope.label}${input.decision ? `, decision ${input.decision}` : ', no decision yet'}: "${input.feedback}"`,
            });

            return {
              success: true,
              message: 'Feedback recorded.',
              result: {
                projectId: input.projectId,
                candidateId: input.candidateId,
              },
            };
          } catch (error) {
            return failure('give_candidate_feedback failed', error);
          }
        },
      },
      pass_to_recruiter: {
        description:
          "Pass on anything the client asks for or says that no other tool records: start the search, more candidates, times for an interview, how an interview went, a question about fees. The recruiter's agent gets it and comes back; tell the client it is with the recruiter.",
        inputSchema: passToRecruiterSchema,
        execute: async (input: z.infer<typeof passToRecruiterSchema>) => {
          try {
            const scope = await this.resolveProjectScope(
              context,
              input.projectId,
            );

            if (!scope) {
              return failure('Project not found for this client');
            }

            await this.tellMainAgent({
              context,
              projectId: input.projectId,
              toolName: 'pass_to_recruiter',
              text: `on ${scope.label}: "${input.note}"`,
            });

            return {
              success: true,
              message: `Passed to the recruiter for ${scope.label}.`,
              result: { projectId: input.projectId },
            };
          } catch (error) {
            return failure('pass_to_recruiter failed', error);
          }
        },
      },
      set_reminder: {
        description:
          "Follow up with this client later, for example when they say they will send something tomorrow. The recruiter's agent is woken then, checks whether it is still needed and has you write. One is kept per role: a new one replaces it. Not for the signed agreement: that follow-up is set for you.",
        inputSchema: setReminderSchema,
        execute: async (input: z.infer<typeof setReminderSchema>) => {
          try {
            const clientContactId = this.resolveClientContactId(context);
            const requestedProjectId = input.projectId ?? context.projectId;

            if (!clientContactId) {
              return failure('No client contact in this thread');
            }

            // The desk chat's own project is not one of the client's roles
            const scope = requestedProjectId
              ? await this.resolveProjectScope(context, requestedProjectId)
              : null;

            if (!scope) {
              return failure('Give the projectId of the role this is about');
            }

            const time = resolveReminderTime(input);

            if ('error' in time) {
              return failure(time.error);
            }

            const name = await this.findClientName(
              context.workspaceId,
              clientContactId,
            );

            await this.reminderService.setReminder({
              workspaceId: context.workspaceId,
              at: time.at,
              note: `${name ?? 'The client'} on ${scope.label}: ${input.note}`,
              setBy: 'client_chat',
              projectId: scope.id,
              clientContactId,
            });

            return {
              success: true,
              message: `Reminder set for ${time.at.toISOString()}.`,
            };
          } catch (error) {
            return failure('The reminder was not set', error);
          }
        },
      },
      send_client_file: {
        description:
          'Send a file back to the client on WhatsApp. The fileId comes from an AgentChat file.',
        inputSchema: sendFileSchema,
        execute: async (input: z.infer<typeof sendFileSchema>) => {
          try {
            const clientContactId = this.resolveClientContactId(context);

            if (!clientContactId) {
              return failure('No client contact in this thread');
            }

            const phone = await this.resolveClientPhone(
              context.workspaceId,
              clientContactId,
            );

            if (!phone) {
              return failure('Client contact has no reachable WhatsApp number');
            }

            const file = await this.fileService.getFileContentById({
              fileId: input.fileId,
              workspaceId: context.workspaceId,
              fileFolder: FileFolder.AgentChat,
            });

            if (!file) {
              return failure('File not found');
            }

            const kind = file.mimeType.startsWith('image/')
              ? 'image'
              : 'document';
            const sent = await this.whatsappCloudSenderService.sendMedia({
              to: phone,
              kind,
              buffer: file.buffer,
              filename: toSentFilename(input.fileName, file.mimeType),
              mimeType: file.mimeType,
              caption: input.caption,
            });

            if (!sent) {
              return failure('WhatsApp rejected the file');
            }

            const attachmentId = await this.tagClientFile({
              context,
              fileId: input.fileId,
              name: input.fileName ?? input.caption,
              fileCategory: kind === 'image' ? 'IMAGE' : 'TEXT_DOCUMENT',
            });

            await this.agentMessageLogService.log({
              workspaceId: context.workspaceId,
              direction: 'out',
              recruiterId: null,
              projectId: context.projectId ?? null,
              phoneFrom:
                this.whatsappCloudSenderService.getAgentPhoneNumberId(),
              phoneTo: `+${phone.replace(/\D/g, '')}`,
              text: input.caption ?? `[file: ${input.fileId}]`,
              externalMessageId: sent.messageId,
              messageObj: {
                threadId: context.threadId ?? null,
                replyToMessageId: null,
                routedBy: 'agent',
              },
              lane: 'client',
              clientContactId,
            });

            return {
              success: true,
              message: 'File sent to the client.',
              result: {
                fileId: input.fileId,
                attachmentId,
                caption: input.caption ?? null,
              },
            };
          } catch (error) {
            return failure('send_client_file failed', error);
          }
        },
      },
      ...buildClientAgreementTools({
        serviceAgreementService: this.serviceAgreementService,
        companyDetailsLookupService: this.companyDetailsLookupService,
        resolveScope: async () => this.resolveAgreementScope(context),
        delivery: { threadId: context.threadId, shouldLogMessage: true },
      }),
      record_signed_agreement: {
        description:
          'Check the signed service agreement the client sent back, save it and tell the recruiter. The fileId comes from the inbound WhatsApp attachment line.',
        inputSchema: recordSignedAgreementSchema,
        execute: ({
          fileId,
          fileName,
        }: z.infer<typeof recordSignedAgreementSchema>) =>
          runAgreementTool(async () => {
            const file = await this.fileService.getFileContentById({
              fileId,
              workspaceId: context.workspaceId,
              fileFolder: FileFolder.AgentChat,
            });

            if (!file) {
              throw new Error('File not found');
            }

            return {
              message: await this.serviceAgreementService.recordSignedCopy({
                scope: this.resolveAgreementScope(context),
                fileId,
                file: {
                  buffer: file.buffer,
                  mimeType: file.mimeType,
                  filename: fileName ?? fileId,
                },
              }),
            };
          }),
      },
    } satisfies Record<ClientAgentToolName, ToolSet[string]>;

    return this.withClientAccess(context, tools);
  }

  // Applied around every tool, so a tool added later is covered too: the
  // contact's switches are checked first, and an end client they may not see
  // is removed from whatever the tool returns.
  private withClientAccess(
    context: ToolProviderContext,
    tools: ToolSet,
  ): ToolSet {
    return Object.fromEntries(
      Object.entries(tools).map(([toolName, tool]) => [
        toolName,
        {
          ...tool,
          execute: async (input: unknown, options: unknown) => {
            const clientContactId = this.resolveClientContactId(context);
            const access = await this.clientAccessService.getAccess({
              workspaceId: context.workspaceId,
              clientContactId,
            });
            const rule = TOOL_SWITCHES[toolName as ClientAgentToolName];

            if (clientContactId && rule && !access[rule.switchName]) {
              return failure(rule.refusal);
            }

            const output = await tool.execute?.(
              input as never,
              options as never,
            );

            return redactCompanyNamesDeep(output, access.hiddenCompanyNames);
          },
        },
      ]),
    ) as ToolSet;
  }

  private resolveAgreementScope(context: ToolProviderContext): AgreementScope {
    const clientContactId = this.resolveClientContactId(context);

    if (!clientContactId) {
      throw new Error('No client contact in this thread');
    }

    return {
      workspaceId: context.workspaceId,
      clientContactId,
      projectId: context.projectId ?? null,
    };
  }

  private resolveClientContactId(context: ToolProviderContext): string | null {
    return context.clientContactId ?? null;
  }

  // A project created from the client lane has no recruiter in the thread
  // context, so fall back to the workspace's phone-bound recruiter (the one
  // the lab speaks as) and then to any non-client member.
  private async resolveClientPhone(
    workspaceId: string,
    clientContactId: string,
  ): Promise<string | null> {
    const rows: Array<{ phone: string | null; callingCode: string | null }> =
      await this.dataSource.query(
        `SELECT person."phonesPrimaryPhoneNumber" AS phone,
              person."phonesPrimaryPhoneCallingCode" AS "callingCode"
       FROM "${getWorkspaceSchemaName(workspaceId)}"."_clientContact" cc
       LEFT JOIN "${getWorkspaceSchemaName(workspaceId)}".person person
         ON person.id = cc."personId" AND person."deletedAt" IS NULL
       WHERE cc.id = $1 AND cc."deletedAt" IS NULL LIMIT 1`,
        [clientContactId],
      );

    const row = rows[0];

    return row ? toPhoneDigits(row.phone, row.callingCode) : null;
  }

  // The main agent decides what a client's message calls for; this only says
  // what happened. A failure must not reach the client.
  private async tellMainAgent({
    context,
    projectId,
    toolName,
    text,
  }: {
    context: ToolProviderContext;
    projectId: string;
    toolName: ClientAgentToolName;
    text: string;
  }): Promise<void> {
    const clientContactId = this.resolveClientContactId(context);

    if (!clientContactId) {
      return;
    }

    this.clientLaneGuardService.audit({
      workspaceId: context.workspaceId,
      action: 'TOOL_CALLED',
      clientContactId,
      projectId,
      toolName,
    });

    try {
      const name = await this.findClientName(
        context.workspaceId,
        clientContactId,
      );

      await this.laneNewsService.publish({
        workspaceId: context.workspaceId,
        projectId,
        lane: 'client',
        events: [
          {
            id: `${clientContactId}:${projectId}:${toolName}:${text}`,
            text: `${name ?? 'The client'} (clientContactId: ${clientContactId}) ${text} (projectId: ${projectId})`,
          },
        ],
      });
    } catch (error) {
      this.logger.error(
        `The main agent was not told about ${toolName} on project ${projectId}: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }

  private async findClientName(
    workspaceId: string,
    clientContactId: string,
  ): Promise<string | null> {
    const schema = getWorkspaceSchemaName(workspaceId);
    const rows: Array<{ name: string | null }> = await this.dataSource.query(
      `SELECT NULLIF(CONCAT_WS(', ',
                COALESCE(NULLIF(TRIM(CONCAT(person."nameFirstName", ' ', person."nameLastName")), ''), cc.name),
                company.name), '') AS name
       FROM "${schema}"."_clientContact" cc
       LEFT JOIN "${schema}".person person
         ON person.id = cc."personId" AND person."deletedAt" IS NULL
       LEFT JOIN "${schema}".company company ON company.id = cc."companyId"
       WHERE cc.id = $1 LIMIT 1`,
      [clientContactId],
    );

    return rows[0]?.name ?? null;
  }

  private async resolveProjectScope(
    context: ToolProviderContext,
    projectId: string,
  ): Promise<{
    id: string;
    label: string;
  } | null> {
    const clientContactId = this.resolveClientContactId(context);

    if (!clientContactId) {
      return null;
    }

    const schema = getWorkspaceSchemaName(context.workspaceId);
    const rows: Array<{
      id: string;
      name: string | null;
      searchName: string | null;
    }> = await this.dataSource.query(
      `SELECT p.id, p.name, p."searchName"
       FROM "${schema}"."_project" p
       WHERE p.id = $1 AND p."deletedAt" IS NULL
         AND ${clientProjectScopeSql(schema, '$2')}
       LIMIT 1`,
      [projectId, clientContactId],
    );
    const row = rows[0];

    return row ? { id: row.id, label: jobLabel(row) } : null;
  }

  // attach_jd_to_project records every JD on the brief
  private async hasJd(
    workspaceId: string,
    projectId: string,
  ): Promise<boolean> {
    const rows: Array<{ id: string }> = await this.dataSource.query(
      `SELECT p.id FROM "${getWorkspaceSchemaName(workspaceId)}"."_project" p
       WHERE p.id = $1 AND p."clientBrief" LIKE '%JD file:%' LIMIT 1`,
      [projectId],
    );

    return rows.length > 0;
  }

  private async appendRequirement(
    workspaceId: string,
    projectId: string,
    requirement: string,
  ): Promise<void> {
    const dated = `${new Date().toISOString().slice(0, 10)}: ${requirement}`;

    await this.appendToProject({
      workspaceId,
      projectId,
      fieldName: 'clientRequirements',
      text: `\n${dated}`,
    });
  }

  // Appended in SQL, not read and written back, so two messages arriving
  // together both keep their text
  private async appendToProject({
    workspaceId,
    projectId,
    fieldName,
    text,
  }: {
    workspaceId: string;
    projectId: string;
    fieldName: 'clientBrief' | 'clientRequirements';
    text: string;
  }): Promise<void> {
    await this.withRepository(
      workspaceId,
      'project',
      (repository: WorkspaceRepository<ProjectRecord>) =>
        repository
          .createQueryBuilder('project')
          .update()
          .set({
            [fieldName]: () => `COALESCE("${fieldName}", '') || :appendedText`,
          })
          .where({ id: projectId })
          .setParameter('appendedText', text)
          .returning('*')
          .execute(),
    );
  }

  private withRepository<TRecord extends { id: string }, TResult>(
    workspaceId: string,
    objectName: string,
    callback: (repository: WorkspaceRepository<TRecord>) => Promise<TResult>,
  ): Promise<TResult> {
    return withWorkspaceRepository(
      {
        globalWorkspaceOrmManager: this.globalWorkspaceOrmManager,
        workspaceId,
        objectName,
      },
      callback,
    );
  }
}
