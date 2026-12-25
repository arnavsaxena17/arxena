import {
  type CanActivate,
  type ExecutionContext,
  Injectable,
  Logger,
  type RawBodyRequest,
  UnauthorizedException,
} from '@nestjs/common';

import { type Request } from 'express';

import {
  getWhatsappWebhookAppSecrets,
  isValidWhatsappWebhookSignature,
} from 'src/engine/core-modules/arx-chat/utils/verify-whatsapp-webhook-signature.util';

// The sender's phone number is the only thing that identifies a recruiter or a
// client on WhatsApp, so an unsigned request could speak as any of them.
@Injectable()
export class WhatsappWebhookSignatureGuard implements CanActivate {
  private readonly logger = new Logger(WhatsappWebhookSignatureGuard.name);

  canActivate(context: ExecutionContext): boolean {
    const request = context
      .switchToHttp()
      .getRequest<RawBodyRequest<Request>>();
    const appSecrets = getWhatsappWebhookAppSecrets();

    if (appSecrets.length === 0) {
      if (process.env.NODE_ENV !== 'production') {
        this.logger.warn(
          'FACEBOOK_WHATSAPP_APP_SECRET is not set: accepting an unverified WhatsApp webhook',
        );

        return true;
      }

      this.logger.error(
        'FACEBOOK_WHATSAPP_APP_SECRET is not set: rejecting every WhatsApp webhook',
      );

      throw new UnauthorizedException('Webhook signature cannot be verified');
    }

    const signatureHeader = request.headers['x-hub-signature-256'];

    if (
      !request.rawBody ||
      !isValidWhatsappWebhookSignature({
        rawBody: request.rawBody,
        signatureHeader:
          typeof signatureHeader === 'string' ? signatureHeader : undefined,
        appSecrets,
      })
    ) {
      this.logger.warn('Rejected a WhatsApp webhook with an invalid signature');

      throw new UnauthorizedException('Invalid webhook signature');
    }

    return true;
  }
}
