import { Injectable } from '@nestjs/common';

import { CredentialVaultRequestService } from 'src/engine/core-modules/credential-vault/services/credential-vault-request.service';
import {
  RequestCredentialToolInputZodSchema,
  type RequestCredentialToolInput,
} from 'src/engine/core-modules/tool/tools/credential-vault-tool/credential-vault-tool.schema';
import { type ToolExecutionContext } from 'src/engine/core-modules/tool/types/tool-execution-context.type';
import { type ToolInput } from 'src/engine/core-modules/tool/types/tool-input.type';
import { type ToolOutput } from 'src/engine/core-modules/tool/types/tool-output.type';
import { type Tool } from 'src/engine/core-modules/tool/types/tool.type';

@Injectable()
export class RequestCredentialTool implements Tool {
  description =
    'Ask the user to store a credential (password, cookie, API key) in the secure vault. Never ask for or accept a password, cookie, API key or OTP in chat: call this tool instead and include the full secure link it returns in your reply. The user fills the form themselves; the secret never reaches the model. Returns { requestId, url, expiresAt }.';
  inputSchema = RequestCredentialToolInputZodSchema;

  constructor(
    private readonly credentialVaultRequestService: CredentialVaultRequestService,
  ) {}

  async execute(
    parameters: ToolInput,
    context: ToolExecutionContext,
  ): Promise<ToolOutput> {
    const input = parameters as RequestCredentialToolInput;

    if (!context.workspaceMemberId) {
      return {
        success: false,
        message: 'Cannot create a secure credential link for this turn.',
        error: 'workspaceMemberId is missing from the tool context',
      };
    }

    const link = await this.credentialVaultRequestService.createRequest({
      workspaceId: context.workspaceId,
      workspaceMemberId: context.workspaceMemberId,
      service: input.service,
      label: input.label,
      fields: input.fields,
      reason: input.reason ?? null,
      threadId: context.threadId ?? null,
      turnId: context.turnId ?? null,
    });

    return {
      success: true,
      message: `Secure link created for ${input.label}. Include this exact URL in your reply to the user and tell them to enter the credential there, not in chat: ${link.url} — never say "I've sent the link" without the URL in the message. The link expires at ${link.expiresAt.toISOString()} and works once.`,
      result: {
        requestId: link.requestId,
        url: link.url,
        expiresAt: link.expiresAt.toISOString(),
      },
    };
  }
}
