import {
  getSystemMetaWhatsappEnvCredentials,
  hasSystemMetaWhatsappCredentials,
  parseSystemMetaAccountFlag,
  resolveUseSystemMetaAccount,
} from 'src/engine/core-modules/arx-chat/utils/meta-whatsapp-account.util';

describe('meta-whatsapp-account.util', () => {
  const originalEnv = { ...process.env };

  const setSystemCredentials = (apiToken?: string, phoneNumberId?: string) => {
    process.env.FACEBOOK_WHATSAPP_API_TOKEN = apiToken;
    process.env.FACEBOOK_WHATSAPP_PHONE_NUMBER_ID = phoneNumberId;
  };

  afterEach(() => {
    process.env = { ...originalEnv };
  });

  describe('parseSystemMetaAccountFlag', () => {
    it('parses the string forms the workspace API returns', () => {
      expect(parseSystemMetaAccountFlag('true')).toBe(true);
      expect(parseSystemMetaAccountFlag(' TRUE ')).toBe(true);
      expect(parseSystemMetaAccountFlag('1')).toBe(true);
      expect(parseSystemMetaAccountFlag('false')).toBe(false);
      expect(parseSystemMetaAccountFlag('0')).toBe(false);
    });

    it('parses booleans', () => {
      expect(parseSystemMetaAccountFlag(true)).toBe(true);
      expect(parseSystemMetaAccountFlag(false)).toBe(false);
    });

    it('returns null for values that carry no decision', () => {
      expect(parseSystemMetaAccountFlag(undefined)).toBeNull();
      expect(parseSystemMetaAccountFlag(null)).toBeNull();
      expect(parseSystemMetaAccountFlag('')).toBeNull();
      expect(parseSystemMetaAccountFlag('maybe')).toBeNull();
    });
  });

  describe('resolveUseSystemMetaAccount', () => {
    it('honours an explicit false even when the instance has credentials', () => {
      setSystemCredentials('system-token', 'system-phone-id');

      expect(resolveUseSystemMetaAccount('false')).toBe(false);
    });

    it('honours an explicit true even when the instance has no credentials', () => {
      setSystemCredentials(undefined, undefined);

      expect(resolveUseSystemMetaAccount('true')).toBe(true);
    });

    it('falls back to the instance credentials when the flag is missing', () => {
      setSystemCredentials('system-token', 'system-phone-id');

      expect(resolveUseSystemMetaAccount(undefined)).toBe(true);
    });

    it('stays off when the flag is missing and the instance has no credentials', () => {
      setSystemCredentials(undefined, undefined);

      expect(resolveUseSystemMetaAccount(undefined)).toBe(false);
    });
  });

  describe('getSystemMetaWhatsappEnvCredentials', () => {
    it('trims the env values and nulls the blanks', () => {
      process.env.FACEBOOK_WHATSAPP_API_TOKEN = '  system-token  ';
      process.env.FACEBOOK_WHATSAPP_PHONE_NUMBER_ID = '   ';
      process.env.FACEBOOK_WHATSAPP_APP_ID = 'system-app-id';
      delete process.env.FACEBOOK_WHATSAPP_ASSET_ID;

      expect(getSystemMetaWhatsappEnvCredentials()).toEqual({
        apiToken: 'system-token',
        phoneNumberId: null,
        appId: 'system-app-id',
        assetId: null,
      });
    });
  });

  describe('hasSystemMetaWhatsappCredentials', () => {
    it('requires both the token and the phone number id', () => {
      setSystemCredentials('system-token', undefined);
      expect(hasSystemMetaWhatsappCredentials()).toBe(false);

      setSystemCredentials('system-token', 'system-phone-id');
      expect(hasSystemMetaWhatsappCredentials()).toBe(true);
    });
  });
});
