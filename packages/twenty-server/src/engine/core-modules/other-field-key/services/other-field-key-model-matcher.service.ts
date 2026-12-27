import { Injectable } from '@nestjs/common';

import { z } from 'zod';

import { createOpenRouterClient, resolveOpenRouterModel } from 'src/engine/core-modules/llm-chat-model/utils/open-router.util';
import { toOpenAiJsonSchemaResponseFormat } from 'src/engine/core-modules/llm-chat-model/utils/to-openai-json-schema-format.util';
import { MeteredLlmService } from 'src/engine/core-modules/metered-llm/metered-llm.service';
import {
  type OtherFieldKeyProposal,
  type OtherFieldKeyScope,
} from 'src/engine/core-modules/other-field-key/types/other-field-key.types';
import { type OtherFieldKeyRegistryEntry } from 'src/engine/core-modules/other-field-key/utils/match-other-field-key.util';

const KeyMatchSchema = z.object({
  matches: z.array(
    z.object({
      proposedKey: z.string(),
      // An existing key holding the same fact, or empty for a new column
      existingKey: z.string(),
    }),
  ),
});

const describeEntry = (entry: {
  key: string;
  label?: string | null;
  description?: string | null;
  type?: string | null;
}): string =>
  [
    `- ${entry.key}`,
    entry.label ? `label "${entry.label}"` : null,
    entry.type ? `type ${entry.type}` : null,
    entry.description ? `means: ${entry.description}` : null,
  ]
    .filter((part) => part !== null)
    .join('; ');

// Words alone cannot tell that ceramicEmployerOps and ceramicInsulatorSanitary
// ask the same thing; the model judges that from labels and descriptions.
@Injectable()
export class OtherFieldKeyModelMatcherService {
  private readonly openRouter = createOpenRouterClient();

  constructor(private readonly meteredLlmService: MeteredLlmService) {}

  async match({
    workspaceId,
    scope,
    proposals,
    candidates,
  }: {
    workspaceId: string;
    scope: OtherFieldKeyScope;
    proposals: OtherFieldKeyProposal[];
    candidates: OtherFieldKeyRegistryEntry[];
  }): Promise<Map<string, string>> {
    if (proposals.length === 0 || candidates.length === 0) {
      return new Map();
    }

    const model = this.resolveModel();
    const systemPrompt = `A table of ${scope === 'person' ? 'people' : 'companies'} stores AI-filled columns under keys. A writer proposes new column keys. For each proposed key, decide whether an existing column already holds the same fact.

Return the existing key when the proposed column asks the same question of the same subject, even if worded or abbreviated differently ("exp15Plus" and "experience15Plus"; "worked at a ceramic insulator or sanitaryware maker" and "ceramic employer").
Return an empty existingKey when it is a different fact: a different threshold (10+ years vs 15+ years), a different subject (current title vs past employer), a broader or narrower fact, or a different answer shape.
When unsure, return an empty existingKey: a wrong reuse overwrites another column's answers.
Only return keys from the existing list. Answer for every proposed key.`;
    const userPrompt = `Existing columns:
${candidates.map(describeEntry).join('\n')}

Proposed columns:
${proposals.map(describeEntry).join('\n')}`;

    const completion = await this.meteredLlmService.openAiChatCompletion(
      { workspaceId, feature: 'FILTER_DESCRIPTION', keySource: 'platform' },
      this.openRouter,
      {
        model,
        messages: [
          { role: 'system' as const, content: systemPrompt },
          { role: 'user' as const, content: userPrompt },
        ],
        response_format: toOpenAiJsonSchemaResponseFormat(
          KeyMatchSchema,
          'other_field_key_match',
        ),
      },
    );
    const parsed = KeyMatchSchema.parse(
      JSON.parse(completion.choices[0]?.message?.content ?? '{"matches":[]}'),
    );
    const existingKeys = new Set(candidates.map((entry) => entry.key));
    const proposedKeys = new Set(proposals.map((proposal) => proposal.key));
    const matches = new Map<string, string>();

    for (const { proposedKey, existingKey } of parsed.matches) {
      // A key the model made up, or one for a proposal it was not asked about,
      // is dropped: the proposal then becomes a new column
      if (proposedKeys.has(proposedKey) && existingKeys.has(existingKey)) {
        matches.set(proposedKey, existingKey);
      }
    }

    return matches;
  }

  private resolveModel(): string {
    const configured = (
      process.env.OTHER_FIELD_KEY_MATCH_MODEL ??
      process.env.OUTREACH_AI_COLUMN_DESIGN_MODEL ??
      ''
    ).trim();
    const fast =
      (process.env.AI_MODELS_DEFAULT_FAST ?? '')
        .split(',')
        .map((entry) => entry.trim())
        .filter((entry) => entry.length > 0)[0] ?? '';

    return resolveOpenRouterModel(configured || fast);
  }
}
