import { MCP_TOOL_DESCRIPTIONS } from 'src/engine/core-modules/arxena-tools/constants/mcp-tool-descriptions.const';
import { isDefined } from 'twenty-shared/utils';
import { z } from 'zod';

import { type ToolRegistryService } from 'src/engine/core-modules/tool-provider/services/tool-registry.service';
import { type ToolContext } from 'src/engine/core-modules/tool-provider/types/tool-context.type';
import {
  buildCompactLearnToolsEntry,
  type CompactLearnToolsResultEntry,
} from 'src/engine/core-modules/tool-provider/utils/build-compact-learn-tools-entry.util';
import { type ToolOutput } from 'src/engine/core-modules/tool/types/tool-output.type';

export const LEARN_TOOLS_TOOL_NAME = 'learn_tools';

// The inline result is always the compact call contract, never the raw JSON
// Schema, so this budget only decides when the full schema is also spilled to
// a file. Spill only when the batch is far beyond the general 16 KB inline
// limit, since the compact entries are already small.
export const LEARN_TOOLS_MAX_INLINE_BYTES = 64000;

const learnToolsAspectSchema = z.enum(['description', 'schema']);

export type LearnToolsAspect = z.infer<typeof learnToolsAspectSchema>;

export const learnToolsInputSchema = z.object({
  toolNames: z
    .array(z.string())
    .describe(
      'Exact tool names. Do not guess tool names. Pass every tool you need to learn in this single array — do not make separate learn_tools calls per tool.',
    ),
  aspects: z
    .array(learnToolsAspectSchema)
    .optional()
    .default(['description', 'schema'])
    .describe(
      'What to learn: ["description"], ["schema"], or ["description", "schema"].',
    ),
});

export type LearnToolsInput = z.infer<typeof learnToolsInputSchema>;

export type LearnToolsResultEntry = {
  name: string;
  description?: string;
  inputSchema?: object;
  inputArgKeys?: string[];
  compositeFilterHints?: Record<string, string>;
  schemaNote?: string;
};

export type LearnToolsResult = {
  tools: Array<LearnToolsResultEntry | CompactLearnToolsResultEntry>;
  notFound: string[];
  suggestions?: Record<string, string[]>;
  message: string;
  spilledTools?: object;
  warnings?: string[];
};

export type LearnToolsOptions = {
  excludeTools?: Set<string>;
  spillLargeOutput?: boolean;
};

export const createLearnToolsTool = (
  toolRegistry: ToolRegistryService,
  context: ToolContext,
  options?: LearnToolsOptions,
) => ({
  description: MCP_TOOL_DESCRIPTIONS.learn_tools,
  inputSchema: learnToolsInputSchema,
  execute: async (parameters: LearnToolsInput): Promise<LearnToolsResult> => {
    const { toolNames, aspects } = parameters;

    const excludeTools = options?.excludeTools;
    const allowedNames = excludeTools
      ? toolNames.filter((name) => !excludeTools.has(name))
      : toolNames;

    const toolInfos = await toolRegistry.getToolInfo(
      allowedNames,
      context,
      aspects,
    );

    const foundNames = new Set(toolInfos.map((toolInfo) => toolInfo.name));
    // Base notFound on allowedNames so excluded tools aren't surfaced as
    // missing (which would also trigger misleading suggestions).
    const notFound = allowedNames.filter((name) => !foundNames.has(name));

    const suggestions: Record<string, string[]> =
      notFound.length > 0
        ? await toolRegistry.suggestSimilarToolNames(notFound, context)
        : {};

    const messageParts: string[] = [];

    if (toolInfos.length > 0) {
      const learnedNames = toolInfos.map((toolInfo) => toolInfo.name);
      const toolNoun = learnedNames.length === 1 ? 'tool' : 'tools';

      messageParts.push(
        `Learned ${learnedNames.length} ${toolNoun}: ${learnedNames.join(', ')}`,
      );
    }

    if (notFound.length > 0) {
      const notFoundDescription = notFound
        .map((name) => {
          const similarToolNames = suggestions[name];

          return similarToolNames?.length
            ? `${name} (did you mean: ${similarToolNames.join(', ')}?)`
            : name;
        })
        .join('; ');

      messageParts.push(`Could not find: ${notFoundDescription}`);
    }

    const learnToolsResult: LearnToolsResult = {
      tools: toolInfos,
      notFound,
      ...(Object.keys(suggestions).length > 0 && { suggestions }),
      message:
        messageParts.length > 0
          ? `${messageParts.join('. ')}.`
          : 'No matching tools found.',
    };

    // The raw JSON Schema is never sent inline. It is mostly $defs/$ref
    // boilerplate the model cannot resolve, and the compact entry already
    // carries the call contract: arg keys, types, enum values and composite
    // filter shapes. The full schema is only spilled to a file for the rare
    // case a long description is needed.
    const compactResult: LearnToolsResult = {
      ...learnToolsResult,
      tools: learnToolsResult.tools.map((tool) =>
        buildCompactLearnToolsEntry(tool),
      ),
    };

    if (options?.spillLargeOutput !== true) {
      return compactResult;
    }

    const spillCandidate: ToolOutput = {
      success: true,
      message: learnToolsResult.message,
      result: { tools: learnToolsResult.tools },
    };

    if (
      Buffer.byteLength(JSON.stringify(spillCandidate)) <=
      LEARN_TOOLS_MAX_INLINE_BYTES
    ) {
      return compactResult;
    }

    const spillOutcome = await toolRegistry.spillToolOutputIfTooLarge(
      spillCandidate,
      context,
      LEARN_TOOLS_TOOL_NAME,
    );

    if (spillOutcome === spillCandidate) {
      return compactResult;
    }

    return {
      ...compactResult,
      tools: learnToolsResult.tools.map((tool) =>
        buildCompactLearnToolsEntry(tool, { schemaSpilled: true }),
      ),
      ...(isDefined(spillOutcome.result) && {
        spilledTools: spillOutcome.result,
      }),
      ...(isDefined(spillOutcome.warnings) && {
        warnings: spillOutcome.warnings,
      }),
    };
  },
});
