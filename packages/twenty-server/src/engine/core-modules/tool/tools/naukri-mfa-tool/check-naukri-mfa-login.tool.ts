import { Injectable } from '@nestjs/common';

import { NAUKRI_MFA_STATUS_POLL_INTERVAL_MS } from 'src/engine/core-modules/naukri-mfa/constants/naukri-mfa.constants';
import { NaukriMfaService } from 'src/engine/core-modules/naukri-mfa/services/naukri-mfa.service';
import { NaukriMfaSessionService } from 'src/engine/core-modules/naukri-mfa/services/naukri-mfa-session.service';
import { type NaukriMfaSession } from 'src/engine/core-modules/naukri-mfa/types/naukri-mfa.types';
import {
  CheckNaukriMfaLoginToolInputZodSchema,
  type CheckNaukriMfaLoginToolInput,
} from 'src/engine/core-modules/tool/tools/naukri-mfa-tool/naukri-mfa-tool.schema';
import { type ToolExecutionContext } from 'src/engine/core-modules/tool/types/tool-execution-context.type';
import { type ToolInput } from 'src/engine/core-modules/tool/types/tool-input.type';
import { type ToolOutput } from 'src/engine/core-modules/tool/types/tool-output.type';
import { type Tool } from 'src/engine/core-modules/tool/types/tool.type';
import { hashPublicToken } from 'src/engine/core-modules/public-token-link/utils/public-token-link.util';

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

@Injectable()
export class CheckNaukriMfaLoginTool implements Tool {
  description =
    'Wait for the recruiter to approve the Naukri login by scanning the QR in the Naukri Recruiter app. Polls the session started by start_naukri_mfa_login for up to waitSeconds (default 20). On SUCCESS it opens the logged-in recruiter portal in the sandbox browser and returns the result. On PENDING it returns waiting; call it again to keep waiting. On EXPIRED or SESSION_TIMEOUT, call start_naukri_mfa_login once more, only when the recruiter says they are ready to scan.';
  inputSchema = CheckNaukriMfaLoginToolInputZodSchema;

  constructor(
    private readonly naukriMfaSessionService: NaukriMfaSessionService,
    private readonly naukriMfaService: NaukriMfaService,
  ) {}

  async execute(
    parameters: ToolInput,
    context: ToolExecutionContext,
  ): Promise<ToolOutput> {
    const input = parameters as CheckNaukriMfaLoginToolInput;
    const waitSeconds = input.waitSeconds ?? 20;
    const deadline = Date.now() + waitSeconds * 1000;

    const resolved = await this.resolveSession(input, context);

    if (!resolved) {
      return {
        success: false,
        message: 'No Naukri MFA login is in progress for this conversation.',
        error: 'no_active_session',
      };
    }

    const { tokenHash } = resolved;
    let session = resolved.session;

    while (true) {
      const refreshed = await this.naukriMfaService.refreshStatus({
        tokenHash,
        session,
      });

      if (!refreshed) {
        return {
          success: false,
          message: 'The Naukri MFA session could not be read.',
          error: 'session_unavailable',
        };
      }

      session = refreshed;

      if (session.status === 'SUCCESS') {
        const loginUrl = session.loginUrl;

        if (!loginUrl) {
          return {
            success: false,
            message:
              'Naukri approved the login but did not return a portal URL.',
            error: 'missing_login_url',
          };
        }

        const opened = await this.naukriMfaService.openLoginUrlInSandbox({
          workspaceId: context.workspaceId,
          workspaceMemberId: context.workspaceMemberId ?? null,
          naukriAccountId: session.naukriAccountId,
          loginUrl,
        });

        if (!opened.opened) {
          return {
            success: false,
            message: 'Naukri approved the login but the portal did not open.',
            error: opened.error ?? 'open_failed',
            result: { status: 'SUCCESS', loginUrl },
          };
        }

        return {
          success: true,
          message:
            'Naukri login approved. The recruiter portal is open in the sandbox browser.',
          result: {
            status: 'SUCCESS',
            loginUrl,
            naukriAccountId: session.naukriAccountId ?? null,
            username: session.username ?? null,
            companyId: session.companyId ?? null,
          },
        };
      }

      if (session.status !== 'PENDING') {
        return {
          success: false,
          message:
            session.status === 'EXPIRED' || session.status === 'SESSION_TIMEOUT'
              ? 'The Naukri QR expired before it was scanned. Ask the recruiter if they are ready to scan before calling start_naukri_mfa_login again: only 2 logins in a row are allowed.'
              : 'Naukri rejected the MFA request. Tell the recruiter before calling start_naukri_mfa_login again: only 2 logins in a row are allowed.',
          error: session.status.toLowerCase(),
          result: { status: session.status },
        };
      }

      if (Date.now() >= deadline) {
        return {
          success: true,
          message:
            'Still waiting for the recruiter to scan the QR. Call check_naukri_mfa_login again to keep waiting.',
          result: {
            status: 'PENDING',
            expiresAt: new Date(session.expiresAt).toISOString(),
          },
        };
      }

      await sleep(
        Math.min(
          NAUKRI_MFA_STATUS_POLL_INTERVAL_MS,
          Math.max(deadline - Date.now(), 0),
        ),
      );
    }
  }

  private async resolveSession(
    input: CheckNaukriMfaLoginToolInput,
    context: ToolExecutionContext,
  ): Promise<{ tokenHash: string; session: NaukriMfaSession } | null> {
    if (input.shareToken) {
      const session = await this.naukriMfaSessionService.get(input.shareToken);

      if (!session) {
        return null;
      }

      return { tokenHash: hashPublicToken(input.shareToken), session };
    }

    if (!context.threadId) {
      return null;
    }

    const latest = await this.naukriMfaSessionService.getLatestForThread({
      workspaceId: context.workspaceId,
      threadId: context.threadId,
    });

    if (!latest) {
      return null;
    }

    return { tokenHash: latest.tokenHash, session: latest.session };
  }
}
