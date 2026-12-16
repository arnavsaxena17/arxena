import { Injectable } from '@nestjs/common';

import { CredentialVaultService } from 'src/engine/core-modules/credential-vault/services/credential-vault.service';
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
    'Start a Naukri recruiter login on the sandbox desktop. Resolves the stored Naukri username and password from the secure vault by credentialId (never ask for them in chat), performs the launcher desktop login, and returns a public scan link for the Naukri Recruiter app QR. Include that exact link in your reply to the recruiter as a plain link — never say "I\'ve sent the link" without the URL in the message, and never screenshot the QR, because it is three rotating frames and a screenshot only carries one. Then call check_naukri_mfa_login to wait for approval.';
  inputSchema = StartNaukriMfaLoginToolInputZodSchema;

  constructor(
    private readonly credentialVaultService: CredentialVaultService,
    private readonly naukriMfaService: NaukriMfaService,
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

    const resolved = await this.credentialVaultService.resolvePayload({
      workspaceId: context.workspaceId,
      workspaceMemberId: context.workspaceMemberId,
      credentialId: input.credentialId,
      service: input.credentialId ? undefined : 'naukri',
    });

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
        message: 'The stored Naukri credential is missing a username or password.',
        error: 'credential_incomplete',
      };
    }

    const result = await this.naukriMfaService.startLogin({
      workspaceId: context.workspaceId,
      workspaceMemberId: context.workspaceMemberId,
      threadId: context.threadId ?? null,
      username,
      password,
    });

    if (result.outcome === 'MFA_REQUIRED') {
      await this.credentialVaultService.markUsed({
        workspaceId: context.workspaceId,
        credentialId: resolved.entry.id,
      });

      return {
        success: true,
        message: `Include this exact scan link in your reply to the recruiter: ${result.scanUrl} — never say "I've sent the link" without the URL in the message. They must scan it with the Naukri Recruiter app logged in as the same account. The code expires in 5 minutes. Then call check_naukri_mfa_login.`,
        result: {
          status: 'MFA_REQUIRED',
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

      return {
        success: true,
        message:
          'Naukri logged in without MFA. Open the recruiter portal in the sandbox browser.',
        result: {
          status: 'LOGGED_IN',
          loginUrl: result.loginUrl ?? null,
        },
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
