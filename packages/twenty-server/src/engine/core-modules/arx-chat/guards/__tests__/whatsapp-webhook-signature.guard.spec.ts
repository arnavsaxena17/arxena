import { type ExecutionContext, UnauthorizedException } from '@nestjs/common';

import { createHmac } from 'crypto';

import { WhatsappWebhookSignatureGuard } from 'src/engine/core-modules/arx-chat/guards/whatsapp-webhook-signature.guard';

const APP_SECRET = 'test-app-secret';
const RAW_BODY = Buffer.from('{"object":"whatsapp_business_account"}');

const sign = (body: Buffer, secret: string) =>
  `sha256=${createHmac('sha256', secret).update(body).digest('hex')}`;

const buildContext = (signature?: string, rawBody: Buffer | null = RAW_BODY) =>
  ({
    switchToHttp: () => ({
      getRequest: () => ({
        headers: signature ? { 'x-hub-signature-256': signature } : {},
        rawBody: rawBody ?? undefined,
      }),
    }),
  }) as unknown as ExecutionContext;

describe('WhatsappWebhookSignatureGuard', () => {
  const originalSecret = process.env.FACEBOOK_WHATSAPP_APP_SECRET;
  const originalNodeEnv = process.env.NODE_ENV;
  const guard = new WhatsappWebhookSignatureGuard();

  beforeEach(() => {
    process.env.FACEBOOK_WHATSAPP_APP_SECRET = APP_SECRET;
  });

  afterEach(() => {
    process.env.NODE_ENV = originalNodeEnv;

    if (originalSecret === undefined) {
      delete process.env.FACEBOOK_WHATSAPP_APP_SECRET;
    } else {
      process.env.FACEBOOK_WHATSAPP_APP_SECRET = originalSecret;
    }
  });

  it('should accept a body signed with the app secret', () => {
    expect(guard.canActivate(buildContext(sign(RAW_BODY, APP_SECRET)))).toBe(
      true,
    );
  });

  it('should accept a body signed with any of several configured secrets', () => {
    process.env.FACEBOOK_WHATSAPP_APP_SECRET = `${APP_SECRET}, second-secret`;

    expect(
      guard.canActivate(buildContext(sign(RAW_BODY, 'second-secret'))),
    ).toBe(true);
  });

  it.each([
    ['the signature is missing', undefined],
    ['the signature is malformed', 'sha256=nothex'],
    ['another secret signed it', sign(RAW_BODY, 'wrong-secret')],
    ['the body was changed', sign(Buffer.from('{}'), APP_SECRET)],
  ])('should reject the request when %s', (_reason, signature) => {
    expect(() => guard.canActivate(buildContext(signature))).toThrow(
      UnauthorizedException,
    );
  });

  it('should reject the request when the raw body is unavailable', () => {
    expect(() =>
      guard.canActivate(buildContext(sign(RAW_BODY, APP_SECRET), null)),
    ).toThrow(UnauthorizedException);
  });

  it('should reject every request in production when no secret is set', () => {
    process.env.FACEBOOK_WHATSAPP_APP_SECRET = ' ';
    process.env.NODE_ENV = 'production';

    expect(() => guard.canActivate(buildContext())).toThrow(
      UnauthorizedException,
    );
  });

  it('should accept unsigned requests outside production when no secret is set', () => {
    delete process.env.FACEBOOK_WHATSAPP_APP_SECRET;
    process.env.NODE_ENV = 'development';

    expect(guard.canActivate(buildContext())).toBe(true);
  });
});
