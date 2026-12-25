import { Injectable } from '@nestjs/common';

import { buildComputerSessionId } from 'src/engine/core-modules/computer/utils/build-computer-session-id.util';
import { CredentialVaultService } from 'src/engine/core-modules/credential-vault/services/credential-vault.service';
import { NaukriAccountService } from 'src/engine/core-modules/naukri-mfa/services/naukri-account.service';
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
    'List the credentials the user has stored in the secure vault. Returns metadata only (id, service, label, account identifier, status, last used) — never the secret. Use it to check whether a credential already exists before asking the user for one. A member can store several Naukri logins: for those it also returns selectedForThisChat and signedInAt (when the server last saw that account signed in; null when never or since logged out). Pass the credentialId as naukriAccountId to work in that account.';
  inputSchema = ListCredentialsToolInputZodSchema;

  constructor(
    private readonly credentialVaultService: CredentialVaultService,
    private readonly naukriAccountService: NaukriAccountService,
  ) {}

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

    const naukriState = await this.naukriStateOf(
      filtered
        .filter((entry) => /naukri/i.test(entry.service))
        .map((entry) => entry.id),
      context,
    );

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
          ...naukriState.get(entry.id),
        })),
      },
    };
  }

  private async naukriStateOf(
    accountIds: string[],
    context: ToolExecutionContext,
  ): Promise<
    Map<string, { selectedForThisChat: boolean; signedInAt: string | null }>
  > {
    if (accountIds.length === 0) {
      return new Map();
    }

    const { workspaceId, workspaceMemberId, threadId } = context;
    const selectedId = await this.naukriAccountService.selectedAccountId({
      workspaceId,
      workspaceMemberId,
      threadId,
    });

    return new Map(
      await Promise.all(
        accountIds.map(
          async (
            naukriAccountId,
          ): Promise<
            [
              string,
              { selectedForThisChat: boolean; signedInAt: string | null },
            ]
          > => {
            const sessionId = buildComputerSessionId({
              workspaceId,
              workspaceMemberId,
              naukriAccountId,
            });
            const signedInAt = sessionId
              ? await this.naukriAccountService.signedInAt(sessionId)
              : undefined;

            return [
              naukriAccountId,
              {
                selectedForThisChat: naukriAccountId === selectedId,
                signedInAt: signedInAt ?? null,
              },
            ];
          },
        ),
      ),
    );
  }
}
