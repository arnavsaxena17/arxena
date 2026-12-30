import { Injectable } from '@nestjs/common';

import { CredentialVaultService } from 'src/engine/core-modules/credential-vault/services/credential-vault.service';
import { NaukriAccountService } from 'src/engine/core-modules/naukri-mfa/services/naukri-account.service';
import { NaukriMfaService } from 'src/engine/core-modules/naukri-mfa/services/naukri-mfa.service';
import {
  StartNaukriMfaLoginToolInputZodSchema,
  type StartNaukriMfaLoginToolInput,
} from 'src/engine/core-modules/tool/tools/naukri-mfa-tool/naukri-mfa-tool.schema';
import { type ToolExecutionContext } from 'src/engine/core-modules/tool/types/tool-execution-context.type';
import { type ToolInput } from 'src/engine/core-modules/tool/types/tool-input.type';
import { type ToolOutput } from 'src/engine/core-modules/tool/types/tool-output.type';
import { type Tool } from 'src/engine/core-modules/tool/types/tool.type';

@Injectable()
export class StartNaukriMfaLoginTool implements Tool {
  description =
    'Start a Naukri recruiter login on the sandbox desktop using the stored vault credential. Each stored Naukri login has its own desktop, so several accounts can stay signed in; the account signed in here becomes the account of this chat. With several stored and none named it returns the list: ask the recruiter which one. If MFA is required, send the exact returned scanUrl to the recruiter with notify_recruiter or return it to the parent for immediate relay. Never screenshot the rotating QR. Call check_naukri_mfa_login to wait for approval. At most 2 logins in a row without a completed one: Naukri locks the account after more, so further calls are refused for up to an hour.';
  inputSchema = StartNaukriMfaLoginToolInputZodSchema;

  constructor(
    private readonly credentialVaultService: CredentialVaultService,
    private readonly naukriMfaService: NaukriMfaService,
    private readonly naukriAccountService: NaukriAccountService,
  ) {}

  async execute(
    parameters: ToolInput,
    context: ToolExecutionContext,
  ): Promise<ToolOutput> {
    const input = parameters as StartNaukriMfaLoginToolInput;

    if (!context.workspaceMemberId) {
      return {
        success: false,
        message: 'Cannot read the credential vault for this turn.',
        error: 'workspaceMemberId is missing from the tool context',
      };
    }

    const scope = {
      workspaceId: context.workspaceId,
      workspaceMemberId: context.workspaceMemberId,
      threadId: context.threadId ?? null,
    };
    const resolution = await this.naukriAccountService.resolve({
      ...scope,
      accountId: input.credentialId,
    });

    if (
      resolution.outcome === 'AMBIGUOUS' ||
      resolution.outcome === 'NOT_FOUND'
    ) {
      return {
        success: false,
        message: 'No Naukri login was started.',
        error: resolution.message,
      };
    }

    const resolved =
      resolution.outcome === 'RESOLVED'
        ? await this.credentialVaultService.resolvePayload({
            workspaceId: context.workspaceId,
            workspaceMemberId: context.workspaceMemberId,
            credentialId: resolution.account.id,
          })
        : null;

    if (!resolved) {
      return {
        success: false,
        message: 'No Naukri credential is stored in the vault.',
        error:
          'Ask the user to store the Naukri recruiter login with request_credential first.',
      };
    }

    const username = resolved.payload.username;
    const password = resolved.payload.password;

    if (!username || !password) {
      return {
        success: false,
        message:
          'The stored Naukri credential is missing a username or password.',
        error: 'credential_incomplete',
      };
    }

    const naukriAccountId = resolved.entry.id;
    const result = await this.naukriMfaService.startLogin({
      ...scope,
      naukriAccountId,
      username,
      password,
    });

    if (result.outcome === 'MFA_REQUIRED' || result.outcome === 'LOGGED_IN') {
      await this.naukriAccountService.select({
        ...scope,
        accountId: naukriAccountId,
      });
    }

    if (result.outcome === 'MFA_REQUIRED') {
      await this.credentialVaultService.markUsed({
        workspaceId: context.workspaceId,
        credentialId: resolved.entry.id,
      });

      return {
        success: true,
        message: `Send this exact scan link to the recruiter with notify_recruiter, or return it to the parent for immediate relay: ${result.scanUrl}. They must scan it with the Naukri Recruiter app logged in as the same account. The code expires in 5 minutes. Then call check_naukri_mfa_login.`,
        result: {
          status: 'MFA_REQUIRED',
          naukriAccountId,
          shareToken: result.shareToken,
          scanUrl: result.scanUrl,
          expiresAt: new Date(result.expiresAt).toISOString(),
          frameCount: result.frameCount,
          registeredMobileNumber: result.registeredMobileNumber ?? null,
        },
      };
    }

    if (result.outcome === 'LOGGED_IN') {
      await this.credentialVaultService.markUsed({
        workspaceId: context.workspaceId,
        credentialId: resolved.entry.id,
      });

      // The login link carries a token: open it here, never hand it to the model
      const opened =
        result.loginUrl === undefined
          ? { opened: false, error: 'no portal link returned' }
          : await this.naukriMfaService.openLoginUrlInSandbox({
              workspaceId: context.workspaceId,
              workspaceMemberId: context.workspaceMemberId,
              naukriAccountId,
              loginUrl: result.loginUrl,
            });

      if (!opened.opened) {
        return {
          success: false,
          message:
            'Naukri accepted the login, but the portal did not open in the sandbox browser.',
          error: opened.error ?? 'portal_not_opened',
        };
      }

      return {
        success: true,
        message:
          'Naukri logged in without MFA and the portal is open in the sandbox browser. Go straight to resdex.naukri.com or hiring.naukri.com.',
        result: { status: 'LOGGED_IN', naukriAccountId },
      };
    }

    if (result.outcome === 'OTP_REQUIRED') {
      return {
        success: false,
        message: result.message,
        error: 'otp_required',
      };
    }

    return {
      success: false,
      message: result.message,
      error: 'naukri_login_failed',
    };
  }
}
