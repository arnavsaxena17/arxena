import { Injectable, Logger } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';

import { type ModelMessage, stepCountIs, tool } from 'ai';
import { type Repository } from 'typeorm';
import { z } from 'zod';

import {
  type WhatsappLeadFile,
  WhatsappLeadHandoffService,
} from 'src/engine/core-modules/recruiter-agent/services/whatsapp-lead-handoff.service';
import { UsageOperationType } from 'src/engine/core-modules/usage/enums/usage-operation-type.enum';
import { WorkspaceEntity } from 'src/engine/core-modules/workspace/workspace.entity';
import { AiSdkExecutionService } from 'src/engine/metadata-modules/ai/ai-billing/services/ai-sdk-execution.service';
import { CHAT_SYSTEM_PROMPTS } from 'src/engine/metadata-modules/ai/ai-chat/constants/chat-system-prompts.const';
import { AI_TELEMETRY_CONFIG } from 'src/engine/metadata-modules/ai/ai-models/constants/ai-telemetry.const';
import { AiModelRegistryService } from 'src/engine/metadata-modules/ai/ai-models/services/ai-model-registry.service';
import { type WhatsappLeadEntity } from './entities/whatsapp-lead.entity';

const MAX_STEPS = 6;
const TURN_TIMEOUT_MS = 60_000;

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

export type LeadTurn = {
  lead: WhatsappLeadEntity;
  // Oldest first, ending with the message being answered
  messages: ModelMessage[];
  workspaceId: string;
  profileName: string | null;
  // Sent by the person and not saved in the workspace yet
  file: WhatsappLeadFile | null;
  // Stores the lead once its records exist
  onSubmitted: (submission: {
    lane: 'candidate' | 'client';
    details: string;
    isFileSaved: boolean;
  }) => Promise<void>;
};

// Talks to a number that has no login. The prompt decides what to ask and what
// a message means; the tools only save what the agent passes them.
@Injectable()
export class WhatsappLeadAgentService {
  private readonly logger = new Logger(WhatsappLeadAgentService.name);

  constructor(
    private readonly aiModelRegistryService: AiModelRegistryService,
    private readonly aiSdkExecutionService: AiSdkExecutionService,
    private readonly whatsappLeadHandoffService: WhatsappLeadHandoffService,
    @InjectRepository(WorkspaceEntity)
    private readonly workspaceRepository: Repository<WorkspaceEntity>,
  ) {}

  async runTurn(turn: LeadTurn): Promise<string> {
    const { lead, workspaceId, profileName, file, messages } = turn;
    const workspace = await this.workspaceRepository.findOneByOrFail({
      id: workspaceId,
    });
    const { model, modelId } =
      await this.aiModelRegistryService.resolveModelForAgentInWorkspace(
        { modelId: workspace.fastModel },
        workspaceId,
      );
    const context = [
      '## This conversation',
      `WhatsApp profile name: ${profileName ?? 'unknown'}`,
      `Already sent to the team: ${lead.stage === 'submitted' ? `yes, as a ${lead.lane}` : 'nothing yet'}`,
      `File waiting to be saved: ${file?.filename ?? 'none'}`,
    ].join('\n');

    const { text } = await this.aiSdkExecutionService.generateText({
      workspaceId,
      modelId,
      operationType: UsageOperationType.AI_CHAT_TOKEN,
      options: {
        model,
        system: `${CHAT_SYSTEM_PROMPTS.WHATSAPP_INTAKE}\n\n${context}`,
        messages,
        tools: this.buildTools(turn),
        stopWhen: stepCountIs(MAX_STEPS),
        abortSignal: AbortSignal.timeout(TURN_TIMEOUT_MS),
        experimental_telemetry: AI_TELEMETRY_CONFIG,
      },
    });

    if (!text.trim()) {
      throw new Error('The WhatsApp intake agent returned no reply');
    }

    return text.trim();
  }

  private buildTools({
    lead,
    workspaceId,
    profileName,
    file,
    onSubmitted,
  }: LeadTurn) {
    const person = { workspaceId, phoneE164: lead.phoneE164, profileName };

    return {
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
