import { Injectable, Logger } from '@nestjs/common';

import path from 'path';

import { FileFolder } from 'twenty-shared/types';
import { v4 } from 'uuid';

import { ApplicationService } from 'src/engine/core-modules/application/application.service';
import { ComputerService } from 'src/engine/core-modules/computer/computer.service';
import { CredentialVaultService } from 'src/engine/core-modules/credential-vault/services/credential-vault.service';
import { type ComputerOutputFile } from 'src/engine/core-modules/computer/drivers/interfaces/computer-driver.interface';
import { buildComputerSessionId } from 'src/engine/core-modules/computer/utils/build-computer-session-id.util';
import { NaukriAccountService } from 'src/engine/core-modules/naukri-mfa/services/naukri-account.service';
import { FileStorageService } from 'src/engine/core-modules/file-storage/services/file-storage.service';
import { FileUrlService } from 'src/engine/core-modules/file/file-url/file-url.service';
import { FileService } from 'src/engine/core-modules/file/services/file.service';
import { ComputerToolInputZodSchema } from 'src/engine/core-modules/tool/tools/computer-tool/computer-tool.schema';
import { type ComputerToolInput } from 'src/engine/core-modules/tool/tools/computer-tool/types/computer-input.type';
import { type ToolExecutionContext } from 'src/engine/core-modules/tool/types/tool-execution-context.type';
import { type ToolInput } from 'src/engine/core-modules/tool/types/tool-input.type';
import { type ToolOutput } from 'src/engine/core-modules/tool/types/tool-output.type';
import {
  type Tool,
  type ToolModelContent,
} from 'src/engine/core-modules/tool/types/tool.type';

export type ComputerToolOutput = {
  action: string;
  summary: string;
  // Visible text of the frontmost window. Present for most actions so the model
  // can verify what happened without paying for an image.
  text?: string;
  windowTitle?: string;
  // The stored Naukri login whose desktop this is
  naukriAccount?: string;
  // noVNC page where the user can watch or take over the desktop
  streamUrl?: string;
  files?: Array<{
    fileId: string;
    filename: string;
    url: string;
    mimeType: string;
  }>;
};

// Some models garble the key after `loadingMessage` into `expressionM`,
// `commandM` and so on. Read such a key as the field it was meant to be, so
// the call runs instead of failing the same way again and again.
const withGarbledKeysRepaired = (parameters: ToolInput): ToolInput => {
  const repaired: Record<string, unknown> = { ...parameters };

  for (const [key, value] of Object.entries(parameters)) {
    const intended = key.replace(/M$/, '');

    if (intended !== key && repaired[intended] === undefined) {
      repaired[intended] = value;
      delete repaired[key];
    }
  }

  return repaired as ToolInput;
};

// Actions that plainly need a Naukri account; any other may run on the
// member's own desktop while no account is chosen
const isNaukriAction = (input: ComputerToolInput): boolean =>
  /naukri/i.test([input.url, input.app, input.command].join(' '));

@Injectable()
export class ComputerTool implements Tool {
  private readonly logger = new Logger(ComputerTool.name);

  description =
    'Operate a real graphical desktop with a browser in a sandbox. Use it when a task needs a website a human would click through (filling a form, reading a page rendered by JavaScript, logging into a site) and no API is available. Every action returns the visible text of the frontmost window, which is cheap; screenshot costs far more tokens, so read_text or a normal action first and only screenshot when you need to see layout. For forms and clicking, take a snapshot, which lists the controls with refs, then do everything you already know in one run_steps call: each separate call costs a full turn. Use eval for page details those cannot reach, and click only when nothing else works, since it needs pixel coordinates you have to guess. Use exec to run shell commands in the sandbox, for example to download and install software a site requires. The desktop is per user (one more for each stored Naukri login, see naukriAccountId) and persists across calls and conversations, so a login or a filled form survives a context reset. The screen is 1280x800; coordinates are pixels from the top-left.';

  inputSchema = ComputerToolInputZodSchema;

  constructor(
    private readonly computerService: ComputerService,
    private readonly fileStorageService: FileStorageService,
    private readonly fileUrlService: FileUrlService,
    private readonly fileService: FileService,
    private readonly applicationService: ApplicationService,
    private readonly credentialVaultService: CredentialVaultService,
    private readonly naukriAccountService: NaukriAccountService,
  ) {}

  async execute(
    parameters: ToolInput,
    context: ToolExecutionContext,
  ): Promise<ToolOutput<ComputerToolOutput>> {
    const input = withGarbledKeysRepaired(parameters) as ComputerToolInput;
    const executionId = v4();

    try {
      const resolution = await this.naukriAccountService.resolve({
        workspaceId: context.workspaceId,
        workspaceMemberId: context.workspaceMemberId,
        threadId: context.threadId,
        accountId: input.naukriAccountId,
      });

      if (
        resolution.outcome === 'NOT_FOUND' ||
        (resolution.outcome === 'AMBIGUOUS' && isNaukriAction(input))
      ) {
        return {
          success: false,
          message: 'No desktop action ran',
          error: resolution.message,
        };
      }

      const naukriAccount =
        resolution.outcome === 'RESOLVED' ? resolution.account : undefined;

      if (naukriAccount && input.naukriAccountId) {
        await this.naukriAccountService.select({
          workspaceId: context.workspaceId,
          workspaceMemberId: context.workspaceMemberId,
          threadId: context.threadId,
          accountId: naukriAccount.id,
        });
      }

      const credentialValue = await this.resolveCredentialValue(input, context);

      if (input.action === 'fill_credential' && !credentialValue) {
        return {
          success: false,
          message: 'Could not resolve the stored credential',
          error:
            'No matching credential in the vault. Ask the user to store it with request_credential first.',
        };
      }

      const result = await this.computerService.execute(
        {
          action: input.action,
          url: input.url,
          reuseOpenTab: true,
          x: input.x,
          y: input.y,
          text: input.text,
          keys: input.keys,
          amount: input.amount,
          durationMs: input.durationMs,
          command: input.command,
          expression: input.expression,
          app: input.app,
          selector: input.selector,
          steps: input.steps,
          credentialValue,
        },
        {
          sessionId: buildComputerSessionId({
            workspaceId: context.workspaceId,
            workspaceMemberId: context.workspaceMemberId,
            threadId: context.threadId,
            naukriAccountId: naukriAccount?.id,
          }),
        },
      );

      const uploadedFiles = await this.uploadFiles(
        result.files,
        context.workspaceId,
        executionId,
      );

      const summary = input.completedMessage ?? result.summary;
      const failedUploadCount =
        result.files.length - (uploadedFiles?.length ?? 0);
      const error =
        result.error ??
        (failedUploadCount > 0
          ? `${failedUploadCount} of ${result.files.length} file(s) could not be saved, so they have no fileId. The action itself ran: only export the file again.`
          : undefined);

      if (error) {
        return {
          success: false,
          message: summary,
          error,
          result: {
            action: input.action,
            summary: result.summary,
            text: result.text,
            windowTitle: result.windowTitle,
            naukriAccount: naukriAccount?.label,
            streamUrl: result.streamUrl,
            files: uploadedFiles,
          },
        };
      }

      return {
        success: true,
        message: summary,
        result: {
          action: input.action,
          summary: result.summary,
          text: result.text,
          windowTitle: result.windowTitle,
          naukriAccount: naukriAccount?.label,
          streamUrl: result.streamUrl,
          files: uploadedFiles,
        },
      };
    } catch (error) {
      this.logger.error('Computer tool execution failed', error);

      const errorMessage =
        error instanceof Error
          ? error.message
          : `Unexpected error: ${String(error)}`;

      return {
        success: false,
        message: 'Desktop action failed',
        error: errorMessage,
      };
    }
  }

  // The model cannot open a signed URL, so a screenshot is only useful if its
  // bytes travel with the tool result. Text stays text; images become image
  // parts the provider can actually see.
  async toModelOutput({
    output,
    context,
  }: {
    output: ToolOutput;
    context: ToolExecutionContext;
  }): Promise<ToolModelContent[]> {
    const result = output.result as ComputerToolOutput | undefined;
    const content: ToolModelContent[] = [];

    const header = [
      result?.summary ?? output.message,
      result?.windowTitle ? `window: ${result.windowTitle}` : '',
      result?.naukriAccount
        ? `desktop of Naukri account: ${result.naukriAccount}`
        : '',
      result?.streamUrl ? `live view: ${result.streamUrl}` : '',
      output.error ? `error: ${output.error}` : '',
    ]
      .filter(Boolean)
      .join('\n');

    content.push({ type: 'text', text: header });

    if (result?.text) {
      content.push({ type: 'text', text: result.text });
    }

    for (const file of result?.files ?? []) {
      if (!file.mimeType.startsWith('image/')) {
        content.push({
          type: 'text',
          text: `[file: ${file.filename} (${file.mimeType}) fileId=${file.fileId}]`,
        });
        continue;
      }

      // The model needs the fileId to hand the screenshot to send_whatsapp_file.
      content.push({
        type: 'text',
        text: `[screenshot ${file.filename} fileId=${file.fileId}]`,
      });

      try {
        const fileContent = await this.fileService.getFileContentById({
          fileId: file.fileId,
          workspaceId: context.workspaceId,
          fileFolder: FileFolder.AgentChat,
        });

        if (!fileContent) {
          content.push({
            type: 'text',
            text: `[screenshot ${file.filename} could not be loaded]`,
          });
          continue;
        }

        content.push({
          type: 'image',
          data: fileContent.buffer.toString('base64'),
          mediaType: fileContent.mimeType || file.mimeType,
        });
      } catch (error) {
        this.logger.warn(
          `Failed to load screenshot ${file.filename} for the model`,
          error,
        );
        content.push({
          type: 'text',
          text: `[screenshot ${file.filename} could not be loaded]`,
        });
      }
    }

    return content;
  }

  // Resolves the secret for fill_credential server-side. The value is passed
  // straight to the driver and never returned in the tool output.
  private async resolveCredentialValue(
    input: ComputerToolInput,
    context: ToolExecutionContext,
  ): Promise<string | undefined> {
    if (input.action !== 'fill_credential' || !input.credentialId) {
      return undefined;
    }

    if (!context.workspaceMemberId) {
      return undefined;
    }

    const resolved = await this.credentialVaultService.resolvePayload({
      workspaceId: context.workspaceId,
      workspaceMemberId: context.workspaceMemberId,
      credentialId: input.credentialId,
    });

    if (!resolved) {
      return undefined;
    }

    const field = input.credentialField ?? 'password';
    const value = resolved.payload[field];

    if (!value) {
      return undefined;
    }

    await this.credentialVaultService.markUsed({
      workspaceId: context.workspaceId,
      credentialId: resolved.entry.id,
    });

    return value;
  }

  private async uploadFiles(
    files: ComputerOutputFile[],
    workspaceId: string,
    executionId: string,
  ): Promise<ComputerToolOutput['files']> {
    if (files.length === 0) {
      return [];
    }

    const { workspaceCustomFlatApplication } =
      await this.applicationService.findWorkspaceTwentyStandardAndCustomApplicationOrThrow(
        { workspaceId },
      );

    const uploadedFiles: NonNullable<ComputerToolOutput['files']> = [];

    for (const file of files) {
      // Storage refuses the brackets and spaces sites put in download names
      const sanitizedFilename = path
        .basename(file.filename)
        .replace(/[^\w.-]/g, '_');

      try {
        const fileId = v4();

        const savedFile = await this.fileStorageService.writeFile({
          sourceFile: file.content,
          fileFolder: FileFolder.AgentChat,
          applicationUniversalIdentifier:
            workspaceCustomFlatApplication.universalIdentifier,
          workspaceId,
          resourcePath: `computer/${executionId}/${fileId}-${sanitizedFilename}`,
          fileId,
          settings: {
            isTemporaryFile: false,
            toDelete: false,
          },
        });

        const signedUrl = await this.fileUrlService.signFileByIdUrl({
          fileId: savedFile.id,
          workspaceId,
          fileFolder: FileFolder.AgentChat,
        });

        uploadedFiles.push({
          fileId: savedFile.id,
          filename: sanitizedFilename,
          url: signedUrl,
          mimeType: file.mimeType,
        });
      } catch (error) {
        this.logger.warn(
          `Failed to upload computer output file ${file.filename}`,
          error,
        );
      }
    }

    return uploadedFiles;
  }
}
