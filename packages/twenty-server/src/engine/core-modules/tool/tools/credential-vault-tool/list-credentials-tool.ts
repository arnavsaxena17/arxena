import { Injectable } from '@nestjs/common';

import { CredentialVaultService } from 'src/engine/core-modules/credential-vault/services/credential-vault.service';
import {
  ListCredentialsToolInputZodSchema,
  type ListCredentialsToolInput,
} from 'src/engine/core-modules/tool/tools/credential-vault-tool/credential-vault-tool.schema';
import { type ToolExecutionContext } from 'src/engine/core-modules/tool/types/tool-execution-context.type';
import { type ToolInput } from 'src/engine/core-modules/tool/types/tool-input.type';
import { type ToolOutput } from 'src/engine/core-modules/tool/types/tool-output.type';
import { type Tool } from 'src/engine/core-modules/tool/types/tool.type';

@Injectable()
export class ListCredentialsTool implements Tool {
  description =
    'List the credentials the user has stored in the secure vault. Returns metadata only (id, service, label, account identifier, status, last used) — never the secret. Use it to check whether a credential already exists before asking the user for one.';
  inputSchema = ListCredentialsToolInputZodSchema;

  constructor(private readonly credentialVaultService: CredentialVaultService) {}

  async execute(
    parameters: ToolInput,
    context: ToolExecutionContext,
  ): Promise<ToolOutput> {
    const input = parameters as ListCredentialsToolInput;

    if (!context.workspaceMemberId) {
      return {
        success: false,
        message: 'Cannot read the credential vault for this turn.',
        error: 'workspaceMemberId is missing from the tool context',
      };
    }

    const entries = await this.credentialVaultService.listEntries({
      workspaceId: context.workspaceId,
      workspaceMemberId: context.workspaceMemberId,
    });

    const filtered = input.service
      ? entries.filter((entry) => entry.service === input.service)
      : entries;

    return {
      success: true,
      message:
        filtered.length === 0
          ? 'No stored credentials match.'
          : `Found ${filtered.length} stored credential(s).`,
      result: {
        credentials: filtered.map((entry) => ({
          credentialId: entry.id,
          service: entry.service,
          label: entry.label,
          accountIdentifier: entry.accountIdentifier,
          kind: entry.kind,
          status: entry.status,
          lastUsedAt: entry.lastUsedAt?.toISOString() ?? null,
          isShared: entry.isShared,
        })),
      },
    };
  }
}
