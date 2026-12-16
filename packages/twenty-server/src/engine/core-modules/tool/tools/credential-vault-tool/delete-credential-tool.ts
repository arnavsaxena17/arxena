import { Injectable } from '@nestjs/common';

import { CredentialVaultService } from 'src/engine/core-modules/credential-vault/services/credential-vault.service';
import {
  DeleteCredentialToolInputZodSchema,
  type DeleteCredentialToolInput,
} from 'src/engine/core-modules/tool/tools/credential-vault-tool/credential-vault-tool.schema';
import { type ToolExecutionContext } from 'src/engine/core-modules/tool/types/tool-execution-context.type';
import { type ToolInput } from 'src/engine/core-modules/tool/types/tool-input.type';
import { type ToolOutput } from 'src/engine/core-modules/tool/types/tool-output.type';
import { type Tool } from 'src/engine/core-modules/tool/types/tool.type';

@Injectable()
export class DeleteCredentialTool implements Tool {
  description =
    'Remove a credential from the secure vault. Use it when the user asks to delete or revoke a stored credential. Returns whether an entry was removed.';
  inputSchema = DeleteCredentialToolInputZodSchema;

  constructor(private readonly credentialVaultService: CredentialVaultService) {}

  async execute(
    parameters: ToolInput,
    context: ToolExecutionContext,
  ): Promise<ToolOutput> {
    const input = parameters as DeleteCredentialToolInput;

    if (!context.workspaceMemberId) {
      return {
        success: false,
        message: 'Cannot modify the credential vault for this turn.',
        error: 'workspaceMemberId is missing from the tool context',
      };
    }

    const deleted = await this.credentialVaultService.deleteEntry({
      workspaceId: context.workspaceId,
      workspaceMemberId: context.workspaceMemberId,
      credentialId: input.credentialId,
    });

    return {
      success: deleted,
      message: deleted
        ? 'Credential removed from the secure vault.'
        : 'No matching credential was found for this user.',
      result: { deleted },
    };
  }
}
