import { Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';

import { type ToolSet } from 'ai';
import { DataSource } from 'typeorm';
import { z } from 'zod';

import {
  buildClientLaneEventId,
  type ClientLaneEvent,
} from 'twenty-shared/arx';
import { FileFolder } from 'twenty-shared/types';

import { AttachmentProcessingService } from 'src/engine/core-modules/arx-chat/utils/attachment-processes';
import {
  type ClientAccess,
  ClientAccessService,
} from 'src/engine/core-modules/client-agent/services/client-access.service';
import { findDefaultRecruiterId } from 'src/engine/core-modules/client-agent/utils/find-default-recruiter-id.util';
import { ClientJobStatusService } from 'src/engine/core-modules/client-agent/services/client-job-status.service';
import { ClientRequestTaskService } from 'src/engine/core-modules/client-agent/services/client-request-task.service';
import { ClientLaneGuardService } from 'src/engine/core-modules/client-agent/services/client-lane-guard.service';
import { clientProjectScopeSql } from 'src/engine/core-modules/client-agent/utils/client-project-scope.util';
import { redactCompanyNamesDeep } from 'src/engine/core-modules/client-agent/utils/redact-company-names.util';
import { FileService } from 'src/engine/core-modules/file/services/file.service';
import { StaticGraphQLService } from 'src/engine/core-modules/graphql/static-graphql.service';
import { ClientNewsService } from 'src/engine/core-modules/recruiter-agent/services/client-news.service';
import { RecruiterApiTokenService } from 'src/engine/core-modules/recruiter-agent/services/recruiter-api-token.service';
import { jobLabel } from 'src/engine/core-modules/recruiter-agent/utils/job-status.util';
import {
  getJobStatusSchema,
  toJobStatusOutput,
} from 'src/engine/core-modules/recruiter-agent/utils/job-status-tool.util';
import { type ClientAgentToolName } from 'src/engine/core-modules/tool-provider/constants/client-agent-tool-names.const';
import { type ClientAgentToolService } from 'src/engine/core-modules/tool-provider/interfaces/client-agent-tool-service.interface';
import { type ToolProviderContext } from 'src/engine/core-modules/tool-provider/interfaces/tool-provider-context.type';
import { type ToolOutput } from 'src/engine/core-modules/tool/types/tool-output.type';
import { AgentMessageLogService } from 'src/engine/core-modules/whatsapp-agent/agent-message-log.service';
import { WhatsappCloudSenderService } from 'src/engine/core-modules/whatsapp-agent/whatsapp-cloud-sender.service';
import { getWorkspaceSchemaName } from 'src/engine/workspace-datasource/utils/get-workspace-schema-name.util';

const failure = (message: string, error?: unknown): ToolOutput => ({
  success: false,
  message,
  error: error instanceof Error ? error.message : (error as string | undefined),
});

const listShortlistedSchema = z.object({
  projectId: z.string().uuid(),
  limit: z.number().int().min(1).max(100).default(50),
});

const candidateSummarySchema = z.object({
  projectId: z.string().uuid(),
  candidateId: z.string().uuid(),
});

const shareRequirementSchema = z.object({
  projectId: z.string().uuid().optional(),
  title: z.string().min(1).describe('Role title'),
  location: z.string().optional(),
  requirements: z
    .string()
    .min(1)
    .describe("The requirement in the client's words"),
});

const updateRequirementsSchema = z.object({
  projectId: z.string().uuid(),
  requirement: z
    .string()
    .min(1)
    .describe('One dated requirement line to append'),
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

const requestMoreSchema = z.object({
  projectId: z.string().uuid(),
  note: z.string().min(1).describe('What the client wants more of'),
});

const sendFileSchema = z.object({
  fileId: z.string().min(1),
  caption: z.string().optional(),
});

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
  update_project_requirements: {
    switchName: 'canShareRequirements',
    refusal:
      'This contact may not share requirements; ask them to go through the recruiter',
  },
  attach_jd_to_project: {
    switchName: 'canShareRequirements',
    refusal:
      'This contact may not share requirements; ask them to go through the recruiter',
  },
};

// Client-lane tools. Every tool resolves the client contact from the thread
// context and checks the project belongs to that contact before reading or
// writing. The model's projectId is never trusted on its own.
@Injectable()
export class ClientAgentToolServiceImpl implements ClientAgentToolService {
  constructor(
    @InjectDataSource()
    private readonly dataSource: DataSource,
    private readonly clientNewsService: ClientNewsService,
    private readonly clientLaneGuardService: ClientLaneGuardService,
    private readonly fileService: FileService,
    private readonly whatsappCloudSenderService: WhatsappCloudSenderService,
    private readonly agentMessageLogService: AgentMessageLogService,
    private readonly clientAccessService: ClientAccessService,
    private readonly clientJobStatusService: ClientJobStatusService,
    private readonly clientRequestTaskService: ClientRequestTaskService,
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
          "Status of one of the client's jobs, open or closed: shared candidates and the client's decisions, updates meant for the client, and their next steps. Use it for any \"what's the status\" question. Pass the job as the client named it, or nothing for the current one. It returns everything the client may know; do not add anything it leaves out.",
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
               LEFT JOIN "${getWorkspaceSchemaName(context.workspaceId)}".person person ON person.id = c."peopleId"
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
          "Create a new project from a client requirement, or update an existing project's client requirements. Every new role or JD gets its own project: omit projectId for it. The recruiter is notified and decides when sourcing starts.",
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

              await this.publishClientEvent({
                context,
                projectId: input.projectId,
                kind: 'requirement_shared',
                discriminator: input.requirements,
                event: {
                  attention: 'turn',
                  projectName: scope.label,
                  requirement: input.requirements,
                },
              });

              return {
                success: true,
                message: `Requirement saved on ${scope.label}.`,
                result: { projectId: input.projectId },
              };
            }

            const recruiterId = await findDefaultRecruiterId(
              this.dataSource,
              context.workspaceId,
            );

            const created: Array<{ id: string }> = await this.dataSource.query(
              `INSERT INTO "${getWorkspaceSchemaName(context.workspaceId)}"."_project"
                 (name, "searchName", "jobLocation", "clientRequirements", "primaryClientContactId", "recruiterId", "isActive", "createdBySource", "updatedBySource", "createdByName", "updatedByName")
               VALUES ($1, $1, $2, $3, $4, $5, true, 'AGENT', 'AGENT', 'Client assistant', 'Client assistant')
               RETURNING id`,
              [
                input.title,
                input.location ?? null,
                input.requirements,
                clientContactId,
                recruiterId,
              ],
            );

            const projectId = created[0]?.id ?? null;

            if (projectId) {
              await this.publishClientEvent({
                context,
                projectId,
                kind: 'requirement_shared',
                discriminator: input.requirements,
                event: {
                  attention: 'turn',
                  projectName: input.title,
                  requirement: input.requirements,
                },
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
      update_project_requirements: {
        description:
          'Append one dated requirement line to a project. Keeps every earlier line.',
        inputSchema: updateRequirementsSchema,
        execute: async (input: z.infer<typeof updateRequirementsSchema>) => {
          try {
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
              input.requirement,
            );

            await this.publishClientEvent({
              context,
              projectId: input.projectId,
              kind: 'requirement_shared',
              discriminator: input.requirement,
              event: {
                attention: 'turn',
                projectName: scope.label,
                requirement: input.requirement,
              },
            });

            return {
              success: true,
              message: `Requirement appended to ${scope.label}.`,
              result: { projectId: input.projectId },
            };
          } catch (error) {
            return failure('update_project_requirements failed', error);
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

            await this.dataSource.query(
              `UPDATE "${getWorkspaceSchemaName(context.workspaceId)}"."_project"
               SET "clientBrief" = COALESCE("clientBrief", '') || $2, "updatedAt" = NOW()
               WHERE id = $1`,
              [
                input.projectId,
                `\nJD file: ${input.fileId}${attachmentId ? ` (attachment ${attachmentId})` : ''}`,
              ],
            );

            await this.publishClientEvent({
              context,
              projectId: input.projectId,
              kind: 'jd_uploaded',
              discriminator: input.fileId,
              event: {
                attention: 'turn',
                fileId: input.fileId,
                projectName: scope.label,
              },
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

            const updated: Array<{ id: string }> = await this.dataSource.query(
              // Wrapped in a SELECT: a bare UPDATE returns [rows, count], which
              // is never empty and reported feedback on unshared candidates
              `WITH updated AS (
                 UPDATE "${getWorkspaceSchemaName(context.workspaceId)}"."_candidate"
                 SET "clientFeedback" = $3,
                     "clientDecision" = COALESCE($4, "clientDecision"),
                     "updatedAt" = NOW()
                 WHERE "projectId" = $1 AND id = $2 AND "deletedAt" IS NULL
                   AND "sharedAt" IS NOT NULL
                 RETURNING id
               ) SELECT id FROM updated`,
              [
                input.projectId,
                input.candidateId,
                input.feedback,
                input.decision ?? null,
              ],
            );

            if (updated.length === 0) {
              return failure('Candidate is not shared on this project');
            }

            await this.publishClientEvent({
              context,
              projectId: input.projectId,
              kind: 'feedback_received',
              discriminator: `${input.candidateId}:${input.decision ?? 'PENDING'}:${input.feedback}`,
              event: {
                attention: 'turn',
                projectName: scope.label,
                candidateId: input.candidateId,
                feedback: input.feedback,
                decision: input.decision ?? null,
              },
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
      request_more_candidates: {
        description:
          'Send the main agent a client request to start sourcing or find more candidates on a project. The main agent asks the recruiter. Also creates a task for the recruiter.',
        inputSchema: requestMoreSchema,
        execute: async (input: z.infer<typeof requestMoreSchema>) => {
          try {
            const scope = await this.resolveProjectScope(
              context,
              input.projectId,
            );

            if (!scope) {
              return failure('Project not found for this client');
            }

            const taskId = await this.clientRequestTaskService.create({
              workspaceId: context.workspaceId,
              projectId: input.projectId,
              clientContactId: scope.clientContactId,
              recruiterId:
                scope.recruiterId ??
                (await findDefaultRecruiterId(
                  this.dataSource,
                  context.workspaceId,
                )),
              title: `Client requested more candidates: ${scope.label}`,
              note: input.note,
            });

            await this.publishClientEvent({
              context,
              projectId: input.projectId,
              kind: 'candidates_requested',
              discriminator: input.note,
              event: {
                attention: 'turn',
                projectName: scope.label,
                note: input.note,
              },
            });

            return {
              success: true,
              message: `Requested more candidates for ${scope.label}. The recruiter has been notified.`,
              result: { projectId: input.projectId, taskId },
            };
          } catch (error) {
            return failure('request_more_candidates failed', error);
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
              filename: `file-${input.fileId}`,
              mimeType: file.mimeType,
              caption: input.caption,
            });

            if (!sent) {
              return failure('WhatsApp rejected the file');
            }

            const attachmentId = await this.tagClientFile({
              context,
              fileId: input.fileId,
              name: input.caption ?? undefined,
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
    const rows: Array<{ phone: string | null }> = await this.dataSource.query(
      `SELECT person."phonesPrimaryPhoneNumber" AS phone
       FROM "${getWorkspaceSchemaName(workspaceId)}"."_clientContact" cc
       LEFT JOIN "${getWorkspaceSchemaName(workspaceId)}".person person ON person.id = cc."personId"
       WHERE cc.id = $1 AND cc."deletedAt" IS NULL LIMIT 1`,
      [clientContactId],
    );

    const phone = rows[0]?.phone;

    return phone && phone.trim().length > 0 ? phone.replace(/\D/g, '') : null;
  }

  private async publishClientEvent({
    context,
    projectId,
    kind,
    discriminator,
    event,
  }: {
    context: ToolProviderContext;
    projectId: string;
    kind: ClientLaneEvent['kind'];
    discriminator: string;
    event: Omit<
      ClientLaneEvent,
      'v' | 'eventId' | 'clientContactId' | 'projectId' | 'kind' | 'at'
    >;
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
      toolName: kind,
    });

    await this.clientNewsService
      .publishEvents({
        workspaceId: context.workspaceId,
        projectId,
        events: [
          {
            v: 1,
            eventId: buildClientLaneEventId({
              clientContactId,
              kind,
              discriminator,
            }),
            clientContactId,
            projectId,
            kind,
            at: new Date().toISOString(),
            ...event,
          },
        ],
      })
      .catch(() => undefined);
  }

  private async resolveProjectScope(
    context: ToolProviderContext,
    projectId: string,
  ): Promise<{
    id: string;
    label: string;
    clientContactId: string;
    recruiterId: string | null;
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
      recruiterId: string | null;
    }> = await this.dataSource.query(
      `SELECT p.id, p.name, p."searchName", p."recruiterId"
       FROM "${schema}"."_project" p
       WHERE p.id = $1 AND p."deletedAt" IS NULL
         AND ${clientProjectScopeSql(schema, '$2')}
       LIMIT 1`,
      [projectId, clientContactId],
    );
    const row = rows[0];

    return row
      ? {
          id: row.id,
          label: jobLabel(row),
          clientContactId,
          recruiterId: row.recruiterId,
        }
      : null;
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

    await this.dataSource.query(
      `UPDATE "${getWorkspaceSchemaName(workspaceId)}"."_project"
       SET "clientRequirements" = COALESCE("clientRequirements", '') || $2, "updatedAt" = NOW()
       WHERE id = $1`,
      [projectId, `\n${dated}`],
    );
  }
}
