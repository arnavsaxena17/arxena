import { createHmac, timingSafeEqual } from 'crypto';

const SIGNATURE_PATTERN = /^sha256=([0-9a-f]{64})$/i;

// One secret per Meta app that posts here, comma-separated: a workspace that
// brings its own Meta app signs with that app's secret.
export const getWhatsappWebhookAppSecrets = (): string[] =>
  (process.env.FACEBOOK_WHATSAPP_APP_SECRET ?? '')
    .split(',')
    .map((secret) => secret.trim())
    .filter((secret) => secret.length > 0);

export const isValidWhatsappWebhookSignature = ({
  rawBody,
  signatureHeader,
  appSecrets,
}: {
  rawBody: Buffer;
  signatureHeader: string | undefined;
  appSecrets: string[];
}): boolean => {
  const signature = SIGNATURE_PATTERN.exec(signatureHeader ?? '')?.[1];

  if (!signature) {
    return false;
  }

  const received = Buffer.from(signature, 'hex');

  return appSecrets.some((appSecret) =>
    timingSafeEqual(
      createHmac('sha256', appSecret).update(rawBody).digest(),
      received,
    ),
  );
};
