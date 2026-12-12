import { WhatsappCloudSenderService } from 'src/engine/core-modules/whatsapp-agent/whatsapp-cloud-sender.service';

// The agent number is the same Meta Cloud API number the Facebook WhatsApp
// integration uses, so the agent services read FACEBOOK_WHATSAPP_* directly.
// These tests pin that there is no second credential set to keep in sync.
describe('WhatsappCloudSenderService credentials', () => {
  const KEYS = [
    'FACEBOOK_WHATSAPP_PHONE_NUMBER_ID',
    'FACEBOOK_WHATSAPP_API_TOKEN',
  ] as const;

  const original: Record<string, string | undefined> = {};

  beforeAll(() => {
    for (const key of KEYS) {
      original[key] = process.env[key];
    }
  });

  afterEach(() => {
    for (const key of KEYS) {
      if (original[key] === undefined) {
        delete process.env[key];
      } else {
        process.env[key] = original[key];
      }
    }
  });

  const clearAll = () => {
    for (const key of KEYS) {
      delete process.env[key];
    }
  };

  // The service reads env in field initializers, so it must be constructed
  // after the env is set.
  const build = () => new WhatsappCloudSenderService();

  it('reads the Facebook WhatsApp number and token', () => {
    clearAll();
    process.env.FACEBOOK_WHATSAPP_PHONE_NUMBER_ID = '407894769081859';
    process.env.FACEBOOK_WHATSAPP_API_TOKEN = 'fb-token';

    const service = build();

    expect(service.isConfigured()).toBe(true);
    expect(service.getAgentPhoneNumberId()).toBe('407894769081859');
  });

  it('is not configured when the Facebook vars are missing', () => {
    clearAll();

    const service = build();

    expect(service.isConfigured()).toBe(false);
    expect(service.getAgentPhoneNumberId()).toBe('');
  });

  it('is not configured when only the number is set', () => {
    clearAll();
    process.env.FACEBOOK_WHATSAPP_PHONE_NUMBER_ID = '407894769081859';

    const service = build();

    expect(service.isConfigured()).toBe(false);
  });

  it('is not configured when only the token is set', () => {
    clearAll();
    process.env.FACEBOOK_WHATSAPP_API_TOKEN = 'fb-token';

    const service = build();

    expect(service.isConfigured()).toBe(false);
  });

  it('treats whitespace-only values as unset', () => {
    clearAll();
    process.env.FACEBOOK_WHATSAPP_PHONE_NUMBER_ID = '   ';
    process.env.FACEBOOK_WHATSAPP_API_TOKEN = '  ';

    const service = build();

    expect(service.isConfigured()).toBe(false);
  });
});
