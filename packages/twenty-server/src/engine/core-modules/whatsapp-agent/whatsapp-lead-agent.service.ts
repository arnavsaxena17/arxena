import { Injectable, Logger } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';

import { type ModelMessage, stepCountIs, tool, type ToolSet } from 'ai';
import { type Repository } from 'typeorm';
import { z } from 'zod';

import { CHASER_WRITING_RULES } from 'src/engine/core-modules/arx-chat/services/whatsapp-api/facebook-whatsapp/chaser-message.util';
import {
  type WhatsappLeadFile,
  WhatsappLeadHandoffService,
} from 'src/engine/core-modules/recruiter-agent/services/whatsapp-lead-handoff.service';
import { CompanyDetailsLookupService } from 'src/engine/core-modules/service-agreement/services/company-details-lookup.service';
import { ServiceAgreementService } from 'src/engine/core-modules/service-agreement/services/service-agreement.service';
import { type AgreementScope } from 'src/engine/core-modules/service-agreement/types/service-agreement.type';
import {
  buildClientAgreementTools,
  runAgreementTool,
} from 'src/engine/core-modules/service-agreement/utils/build-client-agreement-tools.util';
import { ReplyCheckService } from 'src/engine/core-modules/reply-check/reply-check.service';
import { type ReplyCheckLane } from 'src/engine/core-modules/reply-check/types/reply-check.type';
import {
  buildReplyCheckConversation,
  buildRewriteRequest,
} from 'src/engine/core-modules/reply-check/utils/build-reply-check-conversation.util';
import { UsageOperationType } from 'src/engine/core-modules/usage/enums/usage-operation-type.enum';
import { WorkspaceEntity } from 'src/engine/core-modules/workspace/workspace.entity';
import { AiSdkExecutionService } from 'src/engine/metadata-modules/ai/ai-billing/services/ai-sdk-execution.service';
import { CHAT_SYSTEM_PROMPTS } from 'src/engine/metadata-modules/ai/ai-chat/constants/chat-system-prompts.const';
import { AI_TELEMETRY_CONFIG } from 'src/engine/metadata-modules/ai/ai-models/constants/ai-telemetry.const';
import { AiModelRegistryService } from 'src/engine/metadata-modules/ai/ai-models/services/ai-model-registry.service';
import { type WhatsappLeadEntity } from './entities/whatsapp-lead.entity';

// Room to save a role, look the company up and send the agreement
const MAX_STEPS = 8;
// Creating the agreement and reading a signed scan are slow
const TURN_TIMEOUT_MS = 120_000;
const NO_MESSAGE_MARKER = '#DONTRESPOND#';

const includeFileSchema = z
  .boolean()
  .describe('True to save the waiting file with this submission');

const submitClientRequestSchema = z.object({
  companyName: z
    .string()
    .trim()
    .min(1)
    .max(100)
    .describe('Only the name of the company that is hiring'),
  roleTitle: z.string().trim().min(1).max(80).describe('The job title'),
  details: z.string().describe('What the client said about the role'),
  includeFile: includeFileSchema,
});

const addDetailsSchema = z.object({
  details: z.string().describe('What the person added, in their words'),
  includeFile: includeFileSchema,
});

const passToRecruiterSchema = z.object({
  note: z
    .string()
    .trim()
    .min(1)
    .describe(
      "What the client asked for or said, in the client's words, naming the role when they have several",
    ),
});

export type LeadTurn = {
  lead: WhatsappLeadEntity;
  // Oldest first, ending with the message being answered
  messages: ModelMessage[];
  workspaceId: string;
  profileName: string | null;
  // Sent by the person and not saved in the workspace yet
  file: (WhatsappLeadFile & { mimeType: string }) | null;
  // Stores the lead once its records exist
  onSubmitted: (submission: {
    lane: 'candidate' | 'client';
    details: string;
    isFileSaved: boolean;
  }) => Promise<void>;
};

const buildOutboundSection = (
  instruction: string,
  isInsideTemplate: boolean,
): string => `## Write to the client now

The client is not waiting for an answer. The recruiter asks you to write to them:

${instruction}

Reply with only the message to send. You have no tools now: say only what the recruiter and this conversation tell you, and leave out record ids. The recruiter also knows about emails, calls and documents that this chat does not show, so write even when you see no trace of them here. Only if the client has already done or answered here what you would ask for, reply with exactly ${NO_MESSAGE_MARKER}.${isInsideTemplate ? `\n\n${CHASER_WRITING_RULES}` : ''}`;

// Talks to a number that has no login. The prompt decides what to ask and what
// a message means; the tools only save what the agent passes them.
@Injectable()
export class WhatsappLeadAgentService {
  private readonly logger = new Logger(WhatsappLeadAgentService.name);

  constructor(
    private readonly aiModelRegistryService: AiModelRegistryService,
    private readonly aiSdkExecutionService: AiSdkExecutionService,
    private readonly whatsappLeadHandoffService: WhatsappLeadHandoffService,
    private readonly serviceAgreementService: ServiceAgreementService,
    private readonly companyDetailsLookupService: CompanyDetailsLookupService,
    @InjectRepository(WorkspaceEntity)
    private readonly workspaceRepository: Repository<WorkspaceEntity>,
    private readonly replyCheckService: ReplyCheckService,
  ) {}

  async runTurn(turn: LeadTurn): Promise<string> {
    const { lead, workspaceId, profileName, file, messages } = turn;
    const context = [
      '## This conversation',
      `WhatsApp profile name: ${profileName ?? 'unknown'}`,
      `Already sent to the team: ${lead.stage === 'submitted' ? `yes, as a ${lead.lane}` : 'nothing yet'}`,
      `File waiting to be saved: ${file?.filename ?? 'none'}`,
      ...(lead.lane === 'client'
        ? [
            await this.describeAgreementStatus(() =>
              this.resolveAgreementScope({
                workspaceId,
                phoneE164: lead.phoneE164,
                profileName,
              }),
            ),
          ]
        : []),
    ].join('\n');

    return this.generateChecked({
      lane: lead.lane === 'candidate' ? 'candidate' : 'client',
      workspaceId,
      context,
      messages,
      tools: this.buildTools(turn),
    });
  }

  // Writes a message the recruiter asked for, or null when the conversation
  // shows it is not needed. It gets no tools: nothing the client wrote earlier
  // may be acted on again here.
  async writeMessage({
    workspaceId,
    clientContactId,
    projectId,
    messages,
    instruction,
    isInsideTemplate,
  }: {
    workspaceId: string;
    clientContactId: string;
    projectId: string | null;
    // Oldest first
    messages: ModelMessage[];
    instruction: string;
    isInsideTemplate: boolean;
  }): Promise<string | null> {
    const text = await this.generateChecked({
      lane: 'client',
      instruction,
      workspaceId,
      context: [
        '## This conversation',
        await this.describeAgreementStatus(async () => ({
          workspaceId,
          clientContactId,
          projectId,
        })),
        '',
        buildOutboundSection(instruction, isInsideTemplate),
      ].join('\n'),
      messages: [
        ...messages,
        // Models answer the last user message
        { role: 'user', content: '[Write the message to the client now]' },
      ],
    });

    const result = text.includes(NO_MESSAGE_MARKER) ? null : text;
    this.logger.debug(`writeMessage returned ${result === null ? 'no message' : `a message of ${result.length} chars`}`,
    );
    return result;
  }

  // Later attempts get no tools: the first one may have saved a role or sent
  // the agreement, and must not do it twice
  private async generateChecked({
    lane,
    instruction,
    ...request
  }: {
    lane: ReplyCheckLane;
    instruction?: string;
    workspaceId: string;
    context: string;
    messages: ModelMessage[];
    tools?: ToolSet;
  }): Promise<string> {
    const { workspaceId, context, messages } = request;
    const { text, toolResults } = await this.generate(request);

    return this.replyCheckService.improve({
      workspaceId,
      lane,
      draft: text,
      getConversation: () => [
        ...buildReplyCheckConversation(
          // An outbound turn ends with our own cue to write
          instruction ? messages.slice(0, -1) : messages,
        ),
        ...(instruction
          ? [{ from: 'recruiter_instruction' as const, text: instruction }]
          : []),
      ],
      write: async (attempt) =>
        (
          await this.generate({
            workspaceId,
            context,
            messages: [
              ...messages,
              {
                role: 'user',
                content: buildRewriteRequest(attempt, toolResults),
              },
            ],
          })
        ).text,
    });
  }

  private async generate({
    workspaceId,
    context,
    messages,
    tools,
  }: {
    workspaceId: string;
    context: string;
    messages: ModelMessage[];
    tools?: ToolSet;
  }): Promise<{ text: string; toolResults: string[] }> {
    const workspace = await this.workspaceRepository.findOneByOrFail({
      id: workspaceId,
    });
    const { model, modelId } =
      await this.aiModelRegistryService.resolveModelForAgentInWorkspace(
        { modelId: workspace.fastModel },
        workspaceId,
      );
      this.logger.debug(`Resolved model ${modelId} for workspace ${workspaceId} in WhatsappLeadAgentService`);
      this.logger.debug(`Messages: ${JSON.stringify(messages, null, 2)}`);
    const { text, steps } = await this.aiSdkExecutionService.generateText({
      workspaceId,
      modelId,
      operationType: UsageOperationType.AI_CHAT_TOKEN,
      options: {
        model,
        system: `${CHAT_SYSTEM_PROMPTS.WHATSAPP_INTAKE}\n\n${context}`,
        messages,
        ...(tools ? { tools, stopWhen: stepCountIs(MAX_STEPS) } : {}),
        abortSignal: AbortSignal.timeout(TURN_TIMEOUT_MS),
        experimental_telemetry: AI_TELEMETRY_CONFIG,
      },
    });

    if (!text.trim()) {
      throw new Error('The WhatsApp intake agent returned no reply');
    }

    return {
      text: text.trim(),
      toolResults: steps.flatMap((step) =>
        step.toolResults.map(
          ({ toolName, output }) => `${toolName}: ${JSON.stringify(output)}`,
        ),
      ),
    };
  }

  private buildTools({
    lead,
    workspaceId,
    profileName,
    file,
    onSubmitted,
  }: LeadTurn) {
    const person = { workspaceId, phoneE164: lead.phoneE164, profileName };
    const resolveScope = () => this.resolveAgreementScope(person);

    return {
      ...buildClientAgreementTools({
        serviceAgreementService: this.serviceAgreementService,
        companyDetailsLookupService: this.companyDetailsLookupService,
        resolveScope,
        // The intake transcript has only text, so the file is logged here
        delivery: { phone: lead.phoneE164, shouldLogMessage: true },
      }),
      record_signed_agreement: tool({
        description:
          'Check the waiting file as the signed service agreement, save it and tell the recruiter.',
        inputSchema: z.object({}),
        execute: () =>
          runAgreementTool(async () => {
            if (!file) {
              throw new Error(
                'No file is waiting. Ask them to send the signed copy.',
              );
            }

            const message = await this.serviceAgreementService.recordSignedCopy(
              {
                scope: await resolveScope(),
                file,
              },
            );

            await onSubmitted({
              lane: 'client',
              details: '',
              isFileSaved: true,
            });

            return { message };
          }),
      }),
      submit_client_request: tool({
        description:
          'Send a new role to the recruiting team. Call it once per role, when you know the role and the company.',
        inputSchema: submitClientRequestSchema,
        execute: ({ companyName, roleTitle, details, includeFile }) =>
          this.save('submit_client_request', async () => {
            const { isFileSaved } =
              await this.whatsappLeadHandoffService.submitClient({
                ...person,
                companyName,
                roleTitle,
                details: details || null,
                file: includeFile ? file : null,
              });

            await onSubmitted({
              lane: 'client',
              details,
              isFileSaved: includeFile && isFileSaved,
            });

            return 'Sent to the recruiting team as a new role.';
          }),
      }),
      add_to_client_request: tool({
        description:
          'Add details or an updated job description to the latest role this client sent.',
        inputSchema: addDetailsSchema,
        execute: ({ details, includeFile }) =>
          this.save('add_to_client_request', async () => {
            const result =
              await this.whatsappLeadHandoffService.addToClientRequest({
                ...person,
                details: details || null,
                file: includeFile ? file : null,
              });

            if (!result) {
              throw new Error(
                'They have no open request. Use submit_client_request.',
              );
            }

            await onSubmitted({
              lane: 'client',
              details,
              isFileSaved: includeFile && result.isFileSaved,
            });

            return 'Added to their latest role.';
          }),
      }),
      pass_to_recruiter: tool({
        description:
          'Pass on anything a client asks for or says about a role already sent that no other tool records: a reminder, a question, start the search, a call back.',
        inputSchema: passToRecruiterSchema,
        execute: ({ note }) =>
          this.save('pass_to_recruiter', async () => {
            const isPassed =
              await this.whatsappLeadHandoffService.passToRecruiter({
                ...person,
                note,
              });

            if (!isPassed) {
              // Submitting again here would create the same role twice
              throw new Error(
                'No role was found for them. If they have not sent one, collect it first. If they have, do not submit it again: say something went wrong.',
              );
            }

            return 'Passed to the recruiter.';
          }),
      }),
      submit_candidate: tool({
        description:
          'Send a candidate and their CV to the recruiting team, or add to what they sent before.',
        inputSchema: addDetailsSchema,
        execute: ({ details, includeFile }) =>
          this.save('submit_candidate', async () => {
            const { isFileSaved } =
              await this.whatsappLeadHandoffService.submitCandidate({
                ...person,
                details: details || null,
                file: includeFile ? file : null,
              });

            await onSubmitted({
              lane: 'candidate',
              details,
              isFileSaved: includeFile && isFileSaved,
            });

            return 'Sent to the recruiting team.';
          }),
      }),
    };
  }

  private async resolveAgreementScope(person: {
    workspaceId: string;
    phoneE164: string;
    profileName: string | null;
  }): Promise<AgreementScope> {
    const request =
      await this.whatsappLeadHandoffService.findLatestClientRequest(person);

    if (!request) {
      throw new Error(
        'They have not sent a role yet. Use submit_client_request first.',
      );
    }

    return { workspaceId: person.workspaceId, ...request };
  }

  private async describeAgreementStatus(
    resolveScope: () => Promise<AgreementScope>,
  ): Promise<string> {
    try {
      return await this.serviceAgreementService.getStatusForClient(
        await resolveScope(),
      );
    } catch (error) {
      this.logger.warn(
        `No agreement status for a WhatsApp client: ${error instanceof Error ? error.message : String(error)}`,
      );

      return 'Service agreement: unknown. Check get_agreement_status before you mention it.';
    }
  }

  private async save(
    toolName: string,
    callback: () => Promise<string>,
  ): Promise<{ success: boolean; message: string }> {
    try {
      return { success: true, message: await callback() };
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);

      this.logger.error(`WhatsApp intake ${toolName} failed: ${message}`);

      return { success: false, message };
    }
  }
}
