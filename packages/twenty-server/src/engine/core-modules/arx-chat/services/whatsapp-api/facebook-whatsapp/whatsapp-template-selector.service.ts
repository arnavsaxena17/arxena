import { Injectable, Logger } from '@nestjs/common';

import { z } from 'zod';

import {
  DEFAULT_REENGAGEMENT_TEMPLATE,
  getWhatsappTemplateEntry,
  getWhatsappTemplatesByPurpose,
  WHATSAPP_TEMPLATE_REGISTRY,
  type WhatsappTemplatePurpose,
  type WhatsappTemplateRegistryEntry,
} from 'src/engine/core-modules/arx-chat/services/whatsapp-api/facebook-whatsapp/whatsapp-template.registry';
import { MeteredLlmService } from 'src/engine/core-modules/metered-llm/metered-llm.service';
import { normalizeLlmJsonContent } from 'src/engine/core-modules/org-chart-outreach/utils/outreach-company-resolver.util';

export type SelectWhatsappTemplateInput = {
  workspaceId: string;
  purpose: WhatsappTemplatePurpose;
  // The message that failed, so the selector can keep the same intent
  failedMessage?: string;
  candidateFirstName?: string;
  jobPositionName?: string;
  companyName?: string;
  jobLocation?: string;
  candidateSource?: string;
  // Names Meta reports as APPROVED for this workspace. A template that is not
  // approved cannot be sent, so it is never offered to the model.
  approvedTemplateNames: string[];
};

export type SelectWhatsappTemplateResult = {
  templateName: string;
  confidence: 'high' | 'low';
  rationale: string;
  // True when the LLM was not used or its answer was rejected
  usedFallback: boolean;
};

const selectionSchema = z.object({
  templateName: z.string().min(1),
  confidence: z.enum(['high', 'low']).default('low'),
  rationale: z.string().default(''),
});

const buildMenu = (entries: WhatsappTemplateRegistryEntry[]): string =>
  entries
    .map(
      (entry) =>
        `- ${entry.name}: ${entry.description} Use when: ${entry.whenToUse}`,
    )
    .join('\n');

const buildPrompt = (
  input: SelectWhatsappTemplateInput,
  entries: WhatsappTemplateRegistryEntry[],
): string => {
  const facts = [
    input.candidateFirstName
      ? `Candidate first name: ${input.candidateFirstName}`
      : null,
    input.jobPositionName ? `Role: ${input.jobPositionName}` : null,
    input.companyName ? `Hiring company: ${input.companyName}` : null,
    input.jobLocation ? `Location: ${input.jobLocation}` : null,
    input.candidateSource ? `Sourced from: ${input.candidateSource}` : null,
    input.failedMessage
      ? `The message that could not be sent: "${input.failedMessage}"`
      : null,
  ]
    .filter((line): line is string => line !== null)
    .join('\n');

  return [
    'You are choosing which approved WhatsApp template to send to a candidate.',
    'The candidate has not replied in 24 hours, so WhatsApp only allows an approved template.',
    'Pick the single template that best preserves the intent of the message that failed.',
    'Only choose from the list. Do not invent a template name.',
    '',
    'Available templates:',
    buildMenu(entries),
    '',
    'Context:',
    facts || '(none)',
    '',
    'Reply with JSON only: {"templateName": "<name>", "confidence": "high" | "low", "rationale": "<one sentence>"}',
  ].join('\n');
};

// Chooses a template from the registry. The LLM only selects; it never writes
// copy, because a new template would need Meta review and the sender would not
// know how to fill its parameters.
@Injectable()
export class WhatsappTemplateSelectorService {
  private readonly logger = new Logger(WhatsappTemplateSelectorService.name);

  constructor(private readonly meteredLlmService: MeteredLlmService) {}

  // Templates that are both in the registry and approved in Meta. An empty
  // approved list means Meta could not be read, so the registry is used as-is
  // rather than blocking recovery entirely.
  resolveCandidates(
    purpose: WhatsappTemplatePurpose,
    approvedTemplateNames: string[],
  ): WhatsappTemplateRegistryEntry[] {
    const byPurpose = getWhatsappTemplatesByPurpose(purpose);
    const pool = byPurpose.length > 0 ? byPurpose : WHATSAPP_TEMPLATE_REGISTRY;

    if (approvedTemplateNames.length === 0) {
      return pool;
    }

    const approved = new Set(approvedTemplateNames);

    return pool.filter((entry) => approved.has(entry.name));
  }

  async select(
    input: SelectWhatsappTemplateInput,
  ): Promise<SelectWhatsappTemplateResult> {
    const candidates = this.resolveCandidates(
      input.purpose,
      input.approvedTemplateNames,
    );

    if (candidates.length === 0) {
      return this.fallback(input, 'No approved template is available');
    }

    if (candidates.length === 1) {
      return {
        templateName: candidates[0].name,
        confidence: 'high',
        rationale: 'Only one approved template fits this purpose.',
        usedFallback: false,
      };
    }

    try {
      const response = await this.meteredLlmService.invokeJsonChatModel(
        { workspaceId: input.workspaceId, feature: 'AI_BACKGROUND' },
        buildPrompt(input, candidates),
      );
      const raw = normalizeLlmJsonContent(response);

      if (!raw) {
        return this.fallback(input, 'The selector returned no content');
      }

      const parsed = selectionSchema.parse(JSON.parse(raw));
      const chosen = candidates.find(
        (entry) => entry.name === parsed.templateName,
      );

      // A name outside the offered list is a hallucination, not a choice
      if (!chosen) {
        return this.fallback(
          input,
          `The selector chose "${parsed.templateName}", which is not an approved template`,
        );
      }

      return {
        templateName: chosen.name,
        confidence: parsed.confidence,
        rationale: parsed.rationale,
        usedFallback: false,
      };
    } catch (error) {
      return this.fallback(
        input,
        error instanceof Error ? error.message : String(error),
      );
    }
  }

  // Recovery must not depend on the LLM being reachable, so a fixed template
  // per purpose is used when selection fails.
  private fallback(
    input: SelectWhatsappTemplateInput,
    reason: string,
  ): SelectWhatsappTemplateResult {
    const preferred =
      input.purpose === 'reengagement'
        ? DEFAULT_REENGAGEMENT_TEMPLATE
        : getWhatsappTemplatesByPurpose(input.purpose)[0]?.name;

    const approved = new Set(input.approvedTemplateNames);
    const templateName =
      preferred &&
      (approved.size === 0 || approved.has(preferred)) &&
      getWhatsappTemplateEntry(preferred)
        ? preferred
        : (this.resolveCandidates(input.purpose, input.approvedTemplateNames)[0]
            ?.name ?? DEFAULT_REENGAGEMENT_TEMPLATE);

    this.logger.warn(
      `WhatsApp template selection fell back to ${templateName}: ${reason}`,
    );

    return {
      templateName,
      confidence: 'low',
      rationale: `Default template used: ${reason}`,
      usedFallback: true,
    };
  }
}
