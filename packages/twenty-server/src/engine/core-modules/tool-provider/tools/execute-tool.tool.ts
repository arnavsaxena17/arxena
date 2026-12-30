import { MCP_TOOL_DESCRIPTIONS } from 'src/engine/core-modules/arxena-tools/constants/mcp-tool-descriptions.const';
import { jsonSchema } from 'ai';
import { type ToolResultOutput } from '@ai-sdk/provider-utils';
import { type JSONSchema7 } from 'json-schema';
import { z } from 'zod';

import { withProviderCallContext } from 'src/engine/core-modules/provider-call-log/storage/provider-call-context.storage';
import { type ToolRegistryService } from 'src/engine/core-modules/tool-provider/services/tool-registry.service';
import { type ToolContext } from 'src/engine/core-modules/tool-provider/types/tool-context.type';
import { coerceExecuteToolArguments } from 'src/engine/core-modules/tool-provider/utils/coerce-execute-tool-arguments.util';
import { type ToolOutput } from 'src/engine/core-modules/tool/types/tool-output.type';

export const EXECUTE_TOOL_TOOL_NAME = 'execute_tool';

// Loads the bytes of a file a tool produced, so an image can be handed to the
// model instead of a URL it cannot open.
export type ToolImageLoader = (args: {
  fileId: string;
  mimeType: string;
}) => Promise<{ data: string; mediaType: string } | null>;

type ToolOutputFile = {
  fileId?: string;
  mimeType?: string;
  filename?: string;
};

const collectImageFiles = (output: ToolOutput): ToolOutputFile[] => {
  const result = output.result as { files?: ToolOutputFile[] } | undefined;
  // code_interpreter returns files at the top level, not under result
  const topLevelFiles = (output as { files?: ToolOutputFile[] }).files ?? [];

  return [...(result?.files ?? []), ...topLevelFiles].filter(
    (file) =>
      typeof file.fileId === 'string' &&
      typeof file.mimeType === 'string' &&
      file.mimeType.startsWith('image/'),
  );
};

// Metadata and view tools return raw arrays/objects, not a ToolOutput. Reading
// `.message`/`.result` off those yields undefined and the model sees an empty
// text part, so the whole value has to be serialized instead.
const isToolOutput = (value: unknown): value is ToolOutput =>
  typeof value === 'object' &&
  value !== null &&
  !Array.isArray(value) &&
  'success' in value &&
  typeof (value as { success?: unknown }).success === 'boolean';

const executeToolInputZodSchema = z.object({
  toolName: z.string().describe('Exact tool name. Do not guess.'),
  arguments: z
    .record(z.string(), z.unknown())
    .describe(
      'Object matching the schema from learn_tools. Pass a JSON object, never a stringified JSON string.',
    ),
});

export type ExecuteToolInput = z.infer<typeof executeToolInputZodSchema>;

export const executeToolInputSchema = jsonSchema<ExecuteToolInput>(
  () => {
    const schema = z.toJSONSchema(executeToolInputZodSchema, {
      target: 'draft-7',
      io: 'input',
    }) as JSONSchema7;

    schema.additionalProperties = false;

    return schema;
  },
  {
    validate: async (value) => {
      const result = await z.safeParseAsync(
        executeToolInputZodSchema,
        coerceExecuteToolArguments(value),
      );

      return result.success
        ? { success: true, value: result.data }
        : { success: false, error: result.error };
    },
  },
);

// All invocations route through the registry — there is no fast path for
// preloaded or native tools. Native tools are exposed to the model directly
// via the top-level ToolSet passed to streamText, not through this meta-tool.
export const createExecuteToolTool = (
  toolRegistry: ToolRegistryService,
  context: ToolContext,
  options?: {
    excludeTools?: Set<string>;
    compactOutput?: boolean;
    spillLargeOutput?: boolean;
    // When set, image files in a tool result are sent to the model as image
    // parts. Without it the model only sees a file URL it cannot open.
    loadImage?: ToolImageLoader;
  },
) => ({
  description: MCP_TOOL_DESCRIPTIONS.execute_tool,
  inputSchema: executeToolInputSchema,
  execute: async (
    parameters: ExecuteToolInput,
    callOptions?: { toolCallId?: string },
  ): Promise<ToolOutput> => {
    const { toolName, arguments: args = {} } = parameters;
    console.log('executeToolTool', toolName, args);

    // Defense in depth: the model must never pass a raw secret to a tool that
    // now takes a vault credentialId. The prompt says so; this catches a slip.
    if (
      toolName === 'linkedin_unipile_connect_credentials' &&
      ('password' in args || 'username' in args)
    ) {
      return {
        success: false,
        message: 'Credentials cannot be passed directly',
        error:
          'Do not pass username or password. Call request_credential to get a secure link, then pass the credentialId from list_credentials.',
      };
    }

    if (options?.excludeTools?.has(toolName)) {
      return {
        success: false,
        message: `Tool "${toolName}" is not available`,
        error: `Tool "${toolName}" is not available in this context. Use the initialize tool index or learn_tools with exact names.`,
      };
    }

    // Provider requests made by the tool are logged under this call id, the
    // one stored on the chat's message part
    return withProviderCallContext(
      { toolCallId: callOptions?.toolCallId },
      () =>
        toolRegistry.resolveAndExecute(toolName, args, context, {
          compactOutput: options?.compactOutput,
          spillLargeOutput: options?.spillLargeOutput,
        }),
    );
  },
  // A tool reached through execute_tool (the computer tool, for example) has
  // its own toModelOutput bypassed, so images are lifted here instead.
  ...(options?.loadImage && {
    toModelOutput: async ({
      output,
    }: {
      output: ToolOutput;
    }): Promise<ToolResultOutput> => {
      const content: Array<
        | { type: 'text'; text: string }
        | { type: 'image-data'; data: string; mediaType: string }
      > = [];

      if (!isToolOutput(output)) {
        content.push({ type: 'text', text: JSON.stringify(output) });

        return { type: 'content', value: content };
      }

      const imageFiles = collectImageFiles(output);

      const summary = [
        output.message,
        output.error ? `error: ${output.error}` : '',
        ...(output.warnings ?? []),
      ]
        .filter(Boolean)
        .join('\n');

      content.push({ type: 'text', text: summary });

      const result = output.result as
        | { text?: string; summary?: string }
        | undefined;

      if (result?.text) {
        content.push({ type: 'text', text: result.text });
      } else if (result) {
        // Most tools return structured data (records, ids, counts) rather than
        // a text blob. Dropping it leaves the model with only the summary line
        // and no way to act on what the tool found.
        content.push({ type: 'text', text: JSON.stringify(result) });
      }

      // code_interpreter returns stdout/stderr/files at the top level of the
      // output, not under result; without them the model never sees the
      // generated file's fileId.
      const topLevel = output as {
        stdout?: string;
        stderr?: string;
        files?: ToolOutputFile[];
      };

      if (topLevel.stdout) {
        content.push({ type: 'text', text: topLevel.stdout });
      }

      if (topLevel.stderr) {
        content.push({ type: 'text', text: topLevel.stderr });
      }

      if (topLevel.files?.length) {
        content.push({
          type: 'text',
          text: JSON.stringify({ files: topLevel.files }),
        });
      }

      for (const file of imageFiles) {
        const loaded = await options.loadImage!({
          fileId: file.fileId!,
          mimeType: file.mimeType!,
        });

        if (!loaded) {
          content.push({
            type: 'text',
            text: `[image ${file.filename ?? file.fileId} could not be loaded]`,
          });
          continue;
        }

        content.push({
          type: 'image-data',
          data: loaded.data,
          mediaType: loaded.mediaType,
        });
      }

      return { type: 'content', value: content };
    },
  }),
});
