import {
  Controller,
  Get,
  HttpStatus,
  Logger,
  Optional,
  Param,
  Req,
  Res,
  UseGuards,
} from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';

import { type Request, type Response } from 'express';

import { NaukriMfaService } from 'src/engine/core-modules/naukri-mfa/services/naukri-mfa.service';
import { NaukriMfaSessionService } from 'src/engine/core-modules/naukri-mfa/services/naukri-mfa-session.service';
import {
  buildNaukriMfaResultPage,
  buildNaukriMfaScanPage,
} from 'src/engine/core-modules/naukri-mfa/utils/build-naukri-mfa-page.util';
import { PublicTokenLinkService } from 'src/engine/core-modules/public-token-link/services/public-token-link.service';
import { hashPublicToken } from 'src/engine/core-modules/public-token-link/utils/public-token-link.util';
import { WHATSAPP_AGENT_NAUKRI_MFA_APPROVED_EVENT } from 'src/engine/core-modules/whatsapp-agent/whatsapp-agent-automation.constants';
import { type WhatsappAgentAutomationEvent } from 'src/engine/core-modules/whatsapp-agent/whatsapp-agent-automation.types';
import { NoPermissionGuard } from 'src/engine/guards/no-permission.guard';
import { PublicEndpointGuard } from 'src/engine/guards/public-endpoint.guard';

const HTML_CONTENT_TYPE = 'text/html; charset=utf-8';

// The scan page needs an inline script and a same-origin status fetch, which
// the shared no-store policy forbids. Everything else stays locked down.
const SCAN_PAGE_CSP =
  "default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; connect-src 'self'; base-uri 'none'; frame-ancestors 'none'";

@Controller('naukri-mfa')
@UseGuards(PublicEndpointGuard, NoPermissionGuard)
export class NaukriMfaController {
  private readonly logger = new Logger(NaukriMfaController.name);

  constructor(
    private readonly naukriMfaSessionService: NaukriMfaSessionService,
    private readonly naukriMfaService: NaukriMfaService,
    private readonly publicTokenLinkService: PublicTokenLinkService,
    @Optional() private readonly eventEmitter?: EventEmitter2,
  ) {}

  @Get(':shareToken')
  async renderScanPage(
    @Param('shareToken') shareToken: string,
    @Req() request: Request,
    @Res() response: Response,
  ): Promise<void> {
    this.applyScanPageHeaders(response);
    response.set('Content-Type', HTML_CONTENT_TYPE);

    try {
      await this.publicTokenLinkService.assertWithinRateLimit({
        scope: 'naukri-mfa-view',
        key: this.getClientKey(request),
      });
    } catch {
      response
        .status(HttpStatus.TOO_MANY_REQUESTS)
        .send(
          buildNaukriMfaResultPage({
            title: 'Too many attempts',
            message: 'Please wait a minute and try again.',
          }),
        );

      return;
    }

    const session = await this.naukriMfaSessionService.get(shareToken);

    if (!session) {
      response
        .status(HttpStatus.NOT_FOUND)
        .send(
          buildNaukriMfaResultPage({
            title: 'Code expired or already used',
            message:
              'Ask the assistant to start the Naukri login again for a fresh code.',
          }),
        );

      return;
    }

    if (session.status !== 'PENDING') {
      response
        .status(HttpStatus.GONE)
        .send(
          buildNaukriMfaResultPage({
            title:
              session.status === 'SUCCESS'
                ? 'Already approved'
                : 'Code expired',
            message:
              session.status === 'SUCCESS'
                ? 'You can close this page.'
                : 'Ask the assistant to start the Naukri login again for a fresh code.',
          }),
        );

      return;
    }

    const html = await buildNaukriMfaScanPage({
      shareToken,
      frames: session.frames,
      expiresAt: session.expiresAt,
    });

    response.status(HttpStatus.OK).send(html);
  }

  @Get(':shareToken/status')
  async getStatus(
    @Param('shareToken') shareToken: string,
    @Req() request: Request,
    @Res() response: Response,
  ): Promise<void> {
    this.applyScanPageHeaders(response);
    response.set('Content-Type', 'application/json; charset=utf-8');

    try {
      await this.publicTokenLinkService.assertWithinRateLimit({
        scope: 'naukri-mfa-status',
        key: this.getClientKey(request),
      });
    } catch {
      response.status(HttpStatus.TOO_MANY_REQUESTS).json({
        status: 'PENDING',
        expiresAt: 0,
      });

      return;
    }

    const session = await this.naukriMfaSessionService.get(shareToken);

    if (!session) {
      response.status(HttpStatus.OK).json({ status: 'EXPIRED', expiresAt: 0 });

      return;
    }

    const tokenHash = hashPublicToken(shareToken);
    const wasPending = session.status === 'PENDING';
    const refreshed = await this.naukriMfaService.refreshStatus({
      tokenHash,
      session,
    });

    if (wasPending && refreshed.status === 'SUCCESS' && refreshed.threadId) {
      this.eventEmitter?.emit(WHATSAPP_AGENT_NAUKRI_MFA_APPROVED_EVENT, {
        workspaceId: refreshed.workspaceId,
        workspaceMemberId: refreshed.workspaceMemberId,
        threadId: refreshed.threadId,
        eventId: `naukri-mfa-approved-${tokenHash}`,
        reason: 'naukri_mfa_approved',
      } satisfies WhatsappAgentAutomationEvent);
    }

    response.status(HttpStatus.OK).json({
      status: refreshed.status,
      expiresAt: refreshed.expiresAt,
    });
  }

  private applyScanPageHeaders(response: Response): void {
    this.publicTokenLinkService.applyNoStoreHeaders(response);
    response.set('Content-Security-Policy', SCAN_PAGE_CSP);
    response.set('X-Robots-Tag', 'noindex, nofollow');
  }

  private getClientKey(request: Request): string {
    return (
      (request.ip as string | undefined) ??
      request.socket?.remoteAddress ??
      'unknown'
    );
  }
}
