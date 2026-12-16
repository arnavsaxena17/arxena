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
import { AccessTokenService } from 'src/engine/core-modules/auth/token/services/access-token.service';
import { ClientLaneGuardService } from 'src/engine/core-modules/client-agent/services/client-lane-guard.service';
import { FileService } from 'src/engine/core-modules/file/services/file.service';
import { StaticGraphQLService } from 'src/engine/core-modules/graphql/static-graphql.service';
import { AuthProviderEnum } from 'src/engine/core-modules/workspace/types/workspace.type';
import { ClientNewsService } from 'src/engine/core-modules/recruiter-agent/services/client-news.service';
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

const projectIdSchema = z.object({
  projectId: z.string().uuid().describe('The project id'),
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
  requirements: z.string().min(1).describe("The requirement in the client's words"),
});

const updateRequirementsSchema = z.object({
  projectId: z.string().uuid(),
  requirement: z.string().min(1).describe('One dated requirement line to append'),
});

const attachJdSchema = z.object({
  projectId: z.string().uuid(),
  fileId: z.string().min(1).describe('The AgentChat fileId of the uploaded JD'),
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
    private readonly staticGraphQLService?: StaticGraphQLService,
    private readonly accessTokenService?: AccessTokenService,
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
    if (!this.staticGraphQLService || !this.accessTokenService) {
      return null;
    }

    const clientContactId = this.resolveClientContactId(context);

    if (!clientContactId) {
      return null;
    }

    try {
      const apiToken = context.userId
        ? (
            await this.accessTokenService.generateAccessToken({
              userId: context.userId,
              workspaceId: context.workspaceId,
              authProvider: AuthProviderEnum.Password,
            })
          ).token
        : null;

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
      get_project_progress: {
        description:
          "Client-safe progress for one of the client's projects: how many candidates are shared, in interview, offered, or rejected. Never returns internal pipeline or fitment data.",
        inputSchema: projectIdSchema,
        execute: async (input: z.infer<typeof projectIdSchema>) => {
          try {
            const scope = await this.resolveProjectScope(context, input.projectId);

            if (!scope) {
              return failure('Project not found for this client');
            }

            const rows: Array<{ decision: string | null; count: string }> =
              await this.dataSource.query(
                `SELECT "clientDecision" AS decision, COUNT(*)::text AS count
                 FROM "${getWorkspaceSchemaName(context.workspaceId)}"."_candidate"
                 WHERE "projectId" = $1 AND "deletedAt" IS NULL
                   AND "sharedAt" IS NOT NULL
                 GROUP BY 1`,
                [input.projectId],
              );

            const byDecision = Object.fromEntries(
              rows.map((row) => [row.decision ?? 'PENDING', Number(row.count)]),
            );

            return {
              success: true,
              message: `Project ${scope.label}: ${rows.reduce((sum, row) => sum + Number(row.count), 0)} shared candidate(s).`,
              result: { projectId: input.projectId, byDecision },
            };
          } catch (error) {
            return failure('get_project_progress failed', error);
          }
        },
      },
      list_shortlisted_candidates: {
        description:
          'List candidates the recruiter has shared with the client on a project. Only candidates shared with this client are returned.',
        inputSchema: listShortlistedSchema,
        execute: async (input: z.infer<typeof listShortlistedSchema>) => {
          try {
            const scope = await this.resolveProjectScope(context, input.projectId);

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
            const scope = await this.resolveProjectScope(context, input.projectId);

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
          "Create a new project from a client requirement, or update an existing project's client requirements. The recruiter is notified and starts working.",
        inputSchema: shareRequirementSchema,
        execute: async (input: z.infer<typeof shareRequirementSchema>) => {
          try {
            const clientContactId = this.resolveClientContactId(context);

            if (!clientContactId) {
              return failure('No client contact in this thread');
            }

            if (input.projectId) {
              const scope = await this.resolveProjectScope(context, input.projectId);

              if (!scope) {
                return failure('Project not found for this client');
              }

              await this.appendRequirement(context.workspaceId, input.projectId, input.requirements);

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

            const recruiterId = await this.resolveDefaultRecruiterId(
              context.workspaceId,
            );

            const created: Array<{ id: string }> = await this.dataSource.query(
              `INSERT INTO "${getWorkspaceSchemaName(context.workspaceId)}"."_project"
                 (name, "searchName", "jobLocation", "clientRequirements", "primaryClientContactId", "recruiterId", "isActive", "createdBySource", "updatedBySource")
               VALUES ($1, $1, $2, $3, $4, $5, true, 'AGENT', 'AGENT')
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
            const scope = await this.resolveProjectScope(context, input.projectId);

            if (!scope) {
              return failure('Project not found for this client');
            }

            await this.appendRequirement(context.workspaceId, input.projectId, input.requirement);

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
          'Attach an uploaded JD file to a project. The fileId comes from the inbound WhatsApp attachment line.',
        inputSchema: attachJdSchema,
        execute: async (input: z.infer<typeof attachJdSchema>) => {
          try {
            const scope = await this.resolveProjectScope(context, input.projectId);

            if (!scope) {
              return failure('Project not found for this client');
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
            const scope = await this.resolveProjectScope(context, input.projectId);

            if (!scope) {
              return failure('Project not found for this client');
            }

            const updated: Array<{ id: string }> = await this.dataSource.query(
              `UPDATE "${getWorkspaceSchemaName(context.workspaceId)}"."_candidate"
               SET "clientFeedback" = $3,
                   "clientDecision" = COALESCE($4, "clientDecision"),
                   "updatedAt" = NOW()
               WHERE "projectId" = $1 AND id = $2 AND "deletedAt" IS NULL
                 AND "sharedAt" IS NOT NULL
               RETURNING id`,
              [input.projectId, input.candidateId, input.feedback, input.decision ?? null],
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
              result: { projectId: input.projectId, candidateId: input.candidateId },
            };
          } catch (error) {
            return failure('give_candidate_feedback failed', error);
          }
        },
      },
      request_more_candidates: {
        description:
          'Ask the recruiter for more candidates on a project. Creates a task for the recruiter.',
        inputSchema: requestMoreSchema,
        execute: async (input: z.infer<typeof requestMoreSchema>) => {
          try {
            const scope = await this.resolveProjectScope(context, input.projectId);

            if (!scope) {
              return failure('Project not found for this client');
            }

            await this.dataSource.query(
              `INSERT INTO "${getWorkspaceSchemaName(context.workspaceId)}"."_task"
                 (title, body, status, "createdBySource", "updatedBySource")
               VALUES ($1, $2, 'TODO', 'AGENT', 'AGENT')`,
              [`Client requested more candidates: ${scope.label}`, input.note],
            );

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
              result: { projectId: input.projectId },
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
              phoneFrom: this.whatsappCloudSenderService.getAgentPhoneNumberId(),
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

    return tools;
  }

  private resolveClientContactId(context: ToolProviderContext): string | null {
    return context.clientContactId ?? null;
  }

  // A project created from the client lane has no recruiter in the thread
  // context, so fall back to the workspace's phone-bound recruiter (the one
  // the lab speaks as) and then to any non-client member.
  private async resolveDefaultRecruiterId(
    workspaceId: string,
  ): Promise<string | null> {
    const schema = getWorkspaceSchemaName(workspaceId);
    const rows: Array<{ id: string }> = await this.dataSource.query(
      `SELECT wm.id
       FROM "${schema}"."workspaceMember" wm
       LEFT JOIN core."userWorkspace" uw
         ON uw."userId" = wm."userId" AND uw."workspaceId" = $1 AND uw."deletedAt" IS NULL
       WHERE wm."deletedAt" IS NULL
         AND COALESCE(wm."typeWorkspaceMember"::text, '') <> 'CLIENT_TYPE'
       ORDER BY (uw."whatsappPhoneE164" IS NOT NULL) DESC, wm."createdAt" ASC
       LIMIT 1`,
      [workspaceId],
    );

    return rows[0]?.id ?? null;
  }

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
  ): Promise<{ id: string; label: string } | null> {
    const clientContactId = this.resolveClientContactId(context);

    if (!clientContactId) {
      return null;
    }

    const rows: Array<{ id: string; name: string | null; searchName: string | null }> =
      await this.dataSource.query(
        `SELECT p.id, p.name, p."searchName"
         FROM "${getWorkspaceSchemaName(context.workspaceId)}"."_project" p
         WHERE p.id = $1 AND p."deletedAt" IS NULL
           AND (
             p."primaryClientContactId" = $2
             OR EXISTS (
               SELECT 1 FROM "${getWorkspaceSchemaName(context.workspaceId)}"."_clientContact" cc
               WHERE cc."id" = $2 AND cc."projectId" = p.id AND cc."deletedAt" IS NULL
             )
           )
         LIMIT 1`,
        [projectId, clientContactId],
      );

    const row = rows[0];

    return row
      ? { id: row.id, label: row.searchName?.trim() || row.name?.trim() || row.id }
      : null;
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
