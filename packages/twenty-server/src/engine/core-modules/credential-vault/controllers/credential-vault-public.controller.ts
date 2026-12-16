import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Logger,
  Param,
  Post,
  Req,
  Res,
  UseGuards,
} from '@nestjs/common';

import { type Request, type Response } from 'express';

import { CredentialVaultRequestService } from 'src/engine/core-modules/credential-vault/services/credential-vault-request.service';
import {
  type CredentialVaultFieldName,
  type CredentialVaultPayload,
} from 'src/engine/core-modules/credential-vault/types/credential-vault.types';
import {
  buildCredentialVaultFormPage,
  buildCredentialVaultResultPage,
} from 'src/engine/core-modules/credential-vault/utils/build-credential-vault-page.util';
import { PublicTokenLinkService } from 'src/engine/core-modules/public-token-link/services/public-token-link.service';
import { NoPermissionGuard } from 'src/engine/guards/no-permission.guard';
import { PublicEndpointGuard } from 'src/engine/guards/public-endpoint.guard';

const HTML_CONTENT_TYPE = 'text/html; charset=utf-8';

// The vault pages embed the Arxena mark and fonts as data URIs and run the
// expiry countdown inline, which the shared no-store policy forbids.
const VAULT_PAGE_CSP =
  "default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; img-src data:; font-src data:; form-action 'self'; base-uri 'none'; frame-ancestors 'none'";

@Controller('credential-vault/request')
@UseGuards(PublicEndpointGuard, NoPermissionGuard)
export class CredentialVaultPublicController {
  private readonly logger = new Logger(CredentialVaultPublicController.name);

  constructor(
    private readonly credentialVaultRequestService: CredentialVaultRequestService,
    private readonly publicTokenLinkService: PublicTokenLinkService,
  ) {}

  @Get(':token')
  async renderForm(
    @Param('token') token: string,
    @Req() request: Request,
    @Res() response: Response,
  ): Promise<void> {
    this.applyVaultPageHeaders(response);
    response.set('Content-Type', HTML_CONTENT_TYPE);

    try {
      await this.publicTokenLinkService.assertWithinRateLimit({
        scope: 'credential-vault-view',
        key: this.getClientKey(request),
      });
    } catch {
      response
        .status(HttpStatus.TOO_MANY_REQUESTS)
        .send(
          buildCredentialVaultResultPage({
            title: 'Too many attempts',
            message: 'Please wait a minute and try again.',
          }),
        );

      return;
    }

    const view = await this.credentialVaultRequestService.getRequestView(token);

    if (!view) {
      response
        .status(HttpStatus.NOT_FOUND)
        .send(
          buildCredentialVaultResultPage({
            title: 'Link expired or already used',
            message:
              'Ask AI can send you a new secure link if you still need to store this credential.',
          }),
        );

      return;
    }

    response.status(HttpStatus.OK).send(
      buildCredentialVaultFormPage({
        token,
        service: view.service,
        label: view.label,
        fields: view.fields,
        reason: view.reason,
        expiresAt: view.expiresAt,
      }),
    );
  }

  @Post(':token')
  @HttpCode(HttpStatus.OK)
  async submitForm(
    @Param('token') token: string,
    @Body() body: Record<string, unknown>,
    @Req() request: Request,
    @Res() response: Response,
  ): Promise<void> {
    this.applyVaultPageHeaders(response);
    response.set('Content-Type', HTML_CONTENT_TYPE);

    try {
      await this.publicTokenLinkService.assertWithinRateLimit({
        scope: 'credential-vault-submit',
        key: this.getClientKey(request),
      });
    } catch {
      response
        .status(HttpStatus.TOO_MANY_REQUESTS)
        .send(
          buildCredentialVaultResultPage({
            title: 'Too many attempts',
            message: 'Please wait a minute and try again.',
          }),
        );

      return;
    }

    const view = await this.credentialVaultRequestService.getRequestView(token);

    if (!view) {
      response
        .status(HttpStatus.NOT_FOUND)
        .send(
          buildCredentialVaultResultPage({
            title: 'Link expired or already used',
            message:
              'Ask AI can send you a new secure link if you still need to store this credential.',
          }),
        );

      return;
    }

    const payload = this.extractPayload(view.fields, body);
    const missingField = view.fields.find(
      (field) => !payload[field] || payload[field]?.trim() === '',
    );

    if (missingField) {
      response.status(HttpStatus.BAD_REQUEST).send(
        buildCredentialVaultFormPage({
          token,
          service: view.service,
          label: view.label,
          fields: view.fields,
          reason: view.reason,
          expiresAt: view.expiresAt,
          errorMessage: 'Please fill in every field.',
        }),
      );

      return;
    }

    const result = await this.credentialVaultRequestService.submitRequest({
      token,
      payload,
    });

    if (!result) {
      response
        .status(HttpStatus.CONFLICT)
        .send(
          buildCredentialVaultResultPage({
            title: 'Link already used',
            message: 'This secure link has already been submitted.',
          }),
        );

      return;
    }

    this.logger.log(
      `Credential vault form submitted service=${view.service} requestId=${view.requestId}`,
    );

    response.status(HttpStatus.OK).send(
      buildCredentialVaultResultPage({
        title: 'Saved securely',
        message:
          'You can close this window. Ask AI can now use this credential without seeing it.',
      }),
    );
  }

  private extractPayload(
    fields: CredentialVaultFieldName[],
    body: Record<string, unknown>,
  ): CredentialVaultPayload {
    const payload: CredentialVaultPayload = {};

    for (const field of fields) {
      const raw = body[field];

      if (typeof raw === 'string' && raw.trim() !== '') {
        payload[field] = raw;
      }
    }

    return payload;
  }

  private applyVaultPageHeaders(response: Response): void {
    this.publicTokenLinkService.applyNoStoreHeaders(response);
    response.set('Content-Security-Policy', VAULT_PAGE_CSP);
  }

  private getClientKey(request: Request): string {
    return (
      (request.ip as string | undefined) ??
      request.socket?.remoteAddress ??
      'unknown'
    );
  }
}
