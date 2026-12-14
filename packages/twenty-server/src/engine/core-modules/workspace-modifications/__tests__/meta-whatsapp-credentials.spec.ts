import { WorkspaceQueryService } from 'src/engine/core-modules/workspace-modifications/workspace-modifications.service';

describe('WorkspaceQueryService.getMetaWhatsappCredentials', () => {
  const originalEnv = { ...process.env };

  const buildService = (workspace: Record<string, unknown> | null) => {
    const workspaceRepository = {
      findOne: jest.fn().mockResolvedValue(workspace),
    };

    return new WorkspaceQueryService(
      workspaceRepository as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
    );
  };

  beforeEach(() => {
    process.env.FACEBOOK_WHATSAPP_API_TOKEN = 'system-token';
    process.env.FACEBOOK_WHATSAPP_PHONE_NUMBER_ID = 'system-phone-id';
    process.env.FACEBOOK_WHATSAPP_APP_ID = 'system-app-id';
    process.env.FACEBOOK_WHATSAPP_ASSET_ID = 'system-asset-id';
  });

  afterEach(() => {
    process.env = { ...originalEnv };
  });

  it('uses the instance Meta account when the flag is on', async () => {
    const service = buildService({
      id: 'workspace-1',
      useSystemMetaAccount: true,
      facebookWhatsappApiToken: 'workspace-token',
      facebookWhatsappPhoneNumberId: 'workspace-phone-id',
      facebookWhatsappAppId: 'workspace-app-id',
      facebookWhatsappAssetId: 'workspace-asset-id',
    });

    const result = await service.getMetaWhatsappCredentials('workspace-1');

    expect(result).toEqual({
      apiToken: 'system-token',
      phoneNumberId: 'system-phone-id',
      appId: 'system-app-id',
      assetId: 'system-asset-id',
      usesSystemAccount: true,
    });
  });

  it('uses the workspace credentials when the flag is off', async () => {
    const service = buildService({
      id: 'workspace-1',
      useSystemMetaAccount: false,
      facebookWhatsappApiToken: 'workspace-token',
      facebookWhatsappPhoneNumberId: 'workspace-phone-id',
      facebookWhatsappAppId: 'workspace-app-id',
      facebookWhatsappAssetId: 'workspace-asset-id',
    });

    const result = await service.getMetaWhatsappCredentials('workspace-1');

    expect(result).toEqual({
      apiToken: 'workspace-token',
      phoneNumberId: 'workspace-phone-id',
      appId: 'workspace-app-id',
      assetId: 'workspace-asset-id',
      usesSystemAccount: false,
    });
  });

  it('returns nulls when the workspace has no credentials and the flag is off', async () => {
    const service = buildService({
      id: 'workspace-1',
      useSystemMetaAccount: false,
      facebookWhatsappApiToken: null,
      facebookWhatsappPhoneNumberId: null,
      facebookWhatsappAppId: null,
      facebookWhatsappAssetId: null,
    });

    const result = await service.getMetaWhatsappCredentials('workspace-1');

    expect(result.apiToken).toBeNull();
    expect(result.phoneNumberId).toBeNull();
    expect(result.usesSystemAccount).toBe(false);
  });

  it('returns nulls when the workspace does not exist', async () => {
    const service = buildService(null);

    const result = await service.getMetaWhatsappCredentials('workspace-1');

    expect(result).toEqual({
      apiToken: null,
      phoneNumberId: null,
      appId: null,
      assetId: null,
      usesSystemAccount: false,
    });
  });

  it('falls back to the instance Meta account when the flag is missing', async () => {
    const service = buildService({
      id: 'workspace-1',
      useSystemMetaAccount: undefined,
      facebookWhatsappApiToken: null,
      facebookWhatsappPhoneNumberId: null,
      facebookWhatsappAppId: null,
      facebookWhatsappAssetId: null,
    });

    const result = await service.getMetaWhatsappCredentials('workspace-1');

    expect(result).toEqual({
      apiToken: 'system-token',
      phoneNumberId: 'system-phone-id',
      appId: 'system-app-id',
      assetId: 'system-asset-id',
      usesSystemAccount: true,
    });
  });

  it('keeps workspace credentials when the flag is missing and the instance has none', async () => {
    delete process.env.FACEBOOK_WHATSAPP_API_TOKEN;
    delete process.env.FACEBOOK_WHATSAPP_PHONE_NUMBER_ID;

    const service = buildService({
      id: 'workspace-1',
      useSystemMetaAccount: undefined,
      facebookWhatsappApiToken: 'workspace-token',
      facebookWhatsappPhoneNumberId: 'workspace-phone-id',
      facebookWhatsappAppId: 'workspace-app-id',
      facebookWhatsappAssetId: 'workspace-asset-id',
    });

    const result = await service.getMetaWhatsappCredentials('workspace-1');

    expect(result).toEqual({
      apiToken: 'workspace-token',
      phoneNumberId: 'workspace-phone-id',
      appId: 'workspace-app-id',
      assetId: 'workspace-asset-id',
      usesSystemAccount: false,
    });
  });
});
