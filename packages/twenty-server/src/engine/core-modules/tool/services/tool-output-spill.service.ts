import { Injectable, Logger } from '@nestjs/common';

import { FileFolder } from 'twenty-shared/types';
import { isDefined } from 'twenty-shared/utils';
import { v4 } from 'uuid';

import { isObject } from 'class-validator';
import { ApplicationService } from 'src/engine/core-modules/application/application.service';
import { FileStorageService } from 'src/engine/core-modules/file-storage/services/file-storage.service';
import { MAX_INLINE_TOOL_OUTPUT_BYTES } from 'src/engine/core-modules/tool/tools/output-navigation-tool/constants/max-inline-tool-output-bytes.constant';
import { OUTPUT_NAVIGATION_TOOL_NAMES } from 'src/engine/core-modules/tool/tools/output-navigation-tool/constants/output-navigation-tool-names.constant';
import { type ToolOutput } from 'src/engine/core-modules/tool/types/tool-output.type';
import { formatBytes } from 'src/engine/core-modules/tool/utils/format-bytes.util';
import { jsonPreview } from 'src/engine/core-modules/tool/utils/json-preview.util';
import { truncateHeadTail } from 'src/engine/core-modules/tool/utils/truncate-head-tail.util';

type SpillContext = {
  workspaceId: string;
};

type SpillOptions = {
  toolName: string;
};

const OUTPUT_NAVIGATION_TOOL_NAME_SET = new Set<string>(
  OUTPUT_NAVIGATION_TOOL_NAMES,
);

const NAVIGATION_TOOL_TRUNCATION_GUIDANCE =
  'Narrow the query (more specific pattern or paths, lower maxMatches/maxItems/contextChars) or page through the data with the offset parameter to reach the omitted middle.';

const SPILL_FAILURE_TRUNCATION_GUIDANCE =
  'Re-run the tool with narrower filters or pagination to retrieve the omitted middle.';

@Injectable()
export class ToolOutputSpillService {
  private readonly logger = new Logger(ToolOutputSpillService.name);

  constructor(
    private readonly fileStorageService: FileStorageService,
    private readonly applicationService: ApplicationService,
  ) {}

  async spillIfTooLarge(
    output: ToolOutput,
    { workspaceId }: SpillContext,
    options: SpillOptions,
  ): Promise<ToolOutput> {
    if (!isDefined(output) || !isObject(output)) {
      return output;
    }

    let serialized: string | undefined;

    try {
      serialized = JSON.stringify(output);
    } catch {
      return output;
    }

    if (!isDefined(serialized)) {
      return output;
    }

    const sizeBytes = Buffer.byteLength(serialized);

    if (sizeBytes <= MAX_INLINE_TOOL_OUTPUT_BYTES) {
      return output;
    }

    if (OUTPUT_NAVIGATION_TOOL_NAME_SET.has(options.toolName)) {
      return this.buildTruncatedInlineOutput(
        output,
        serialized,
        sizeBytes,
        NAVIGATION_TOOL_TRUNCATION_GUIDANCE,
      );
    }

    try {
      const preview = jsonPreview(output);
      const fileId = v4();
      const filename = `tool-output-${options.toolName}-${fileId}.json`;

      const { workspaceCustomFlatApplication } =
        await this.applicationService.findWorkspaceTwentyStandardAndCustomApplicationOrThrow(
          { workspaceId },
        );

      const savedFile = await this.fileStorageService.writeFile({
        sourceFile: Buffer.from(serialized),
        fileFolder: FileFolder.AgentChat,
        applicationUniversalIdentifier:
          workspaceCustomFlatApplication.universalIdentifier,
        workspaceId,
        resourcePath: `tool-output-spill/${fileId}.json`,
        fileId,
        settings: {
          isTemporaryFile: false,
          toDelete: false,
        },
      });

      this.logger.log(
        `[AI_CHAT] spill tool=${options.toolName} bytes=${sizeBytes} limit=${MAX_INLINE_TOOL_OUTPUT_BYTES} fileId=${savedFile.id}`,
      );

      const hint = `Output too large to inline (${formatBytes(sizeBytes)}). "preview" is a truncated sample (first items, all keys). To analyze or export CSV/Excel from the full JSON, call code_interpreter with files:[{fileId: outputRef.fileId, filename}] and parse /home/user/{filename} — never paste the JSON into the code string. For path peeks only, use extract_json_paths; for text/regex grep use search_output (requires pattern; not for CSV export). Learn those tools via learn_tools then execute_tool. These are registry tools, not directly callable.`;

      // Media files (screenshots) are small and are read by fileId downstream
      // (WhatsApp delivery, model image parts). The preview truncates them, so
      // carry the originals on the envelope.
      const resultFiles = (output.result as { files?: unknown } | undefined)
        ?.files;
      const topLevelFiles = (output as { files?: unknown }).files;

      return {
        success: output.success,
        message: output.message,
        result: {
          spilled: true,
          outputRef: {
            fileId: savedFile.id,
            filename,
          },
          preview,
          hint,
          ...(Array.isArray(resultFiles) && resultFiles.length > 0
            ? { files: resultFiles }
            : {}),
        },
        ...(Array.isArray(topLevelFiles) && topLevelFiles.length > 0
          ? { files: topLevelFiles }
          : {}),
      } as ToolOutput;
    } catch (error) {
      this.logger.warn(
        `Failed to spill large output for "${options.toolName}"; returning truncated output inline.`,
        error,
      );

      return {
        ...this.buildTruncatedInlineOutput(
          output,
          serialized,
          sizeBytes,
          SPILL_FAILURE_TRUNCATION_GUIDANCE,
        ),
        warnings: [
          ...(output.warnings ?? []),
          'Large output spill failed; the output was truncated inline.',
        ],
      };
    }
  }

  private buildTruncatedInlineOutput(
    output: ToolOutput,
    serialized: string,
    sizeBytes: number,
    guidance: string,
  ): ToolOutput {
    return {
      success: output.success,
      message: output.message,
      result: {
        truncated: true,
        originalSizeBytes: sizeBytes,
        content: truncateHeadTail({
          text: serialized,
          maxBytes: MAX_INLINE_TOOL_OUTPUT_BYTES,
          guidance,
        }),
      },
    };
  }
}
