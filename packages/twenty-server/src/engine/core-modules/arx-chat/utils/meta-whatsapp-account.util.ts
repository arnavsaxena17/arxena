// A workspace either brings its own Meta app credentials or opts into the
// instance's shared Meta account through `use_system_meta_account`. The flag is
// authoritative when present; when it is missing (older workspace payloads, a
// workspace row that predates the column) the instance env credentials are used
// as a fallback instead of failing the send.

export const parseSystemMetaAccountFlag = (value: unknown): boolean | null => {
  if (typeof value === 'boolean') {
    return value;
  }

  if (typeof value !== 'string') {
    return null;
  }

  const normalized = value.trim().toLowerCase();

  if (normalized === 'true' || normalized === '1') {
    return true;
  }

  if (normalized === 'false' || normalized === '0') {
    return false;
  }

  return null;
};

export const getSystemMetaWhatsappEnvCredentials = () => ({
  apiToken: process.env.FACEBOOK_WHATSAPP_API_TOKEN?.trim() || null,
  phoneNumberId: process.env.FACEBOOK_WHATSAPP_PHONE_NUMBER_ID?.trim() || null,
  appId: process.env.FACEBOOK_WHATSAPP_APP_ID?.trim() || null,
  assetId: process.env.FACEBOOK_WHATSAPP_ASSET_ID?.trim() || null,
});

export const hasSystemMetaWhatsappCredentials = (): boolean => {
  const { apiToken, phoneNumberId } = getSystemMetaWhatsappEnvCredentials();

  return !!apiToken && !!phoneNumberId;
};

export const resolveUseSystemMetaAccount = (flagValue: unknown): boolean => {
  const parsedFlag = parseSystemMetaAccountFlag(flagValue);

  if (parsedFlag !== null) {
    return parsedFlag;
  }

  return hasSystemMetaWhatsappCredentials();
};
