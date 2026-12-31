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

describe('WorkspaceQueryService.findWorkspaceIdsByWhatsappIdentifiers', () => {
  const originalEnv = { ...process.env };

  const buildService = () => {
    const metadataDataSource = {
      query: jest.fn().mockResolvedValue([{ id: 'workspace-1' }]),
    };

    const service = new WorkspaceQueryService(
      {} as never,
      {} as never,
      {} as never,
      metadataDataSource as never,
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

    return { service, metadataDataSource };
  };

  beforeEach(() => {
    process.env.FACEBOOK_WHATSAPP_PHONE_NUMBER_ID = '407894769081859';
  });

  afterEach(() => {
    process.env = { ...originalEnv };
  });

  it('includes workspaces on the shared instance Meta account', async () => {
    const { service, metadataDataSource } = buildService();

    await service.findWorkspaceIdsByWhatsappIdentifiers({
      phoneNumberId: '407894769081859',
    });

    const [query, params] = metadataDataSource.query.mock.calls[0];

    expect(query).toContain('"use_system_meta_account" IS TRUE');
    expect(params).toEqual(['%407894769081859%']);
  });

  it('excludes deleted workspaces from every identifier match', async () => {
    const { service, metadataDataSource } = buildService();

    await service.findWorkspaceIdsByWhatsappIdentifiers({
      phoneNumberId: '407894769081859',
    });

    const [query] = metadataDataSource.query.mock.calls[0];

    expect(query).toMatch(/WHERE "deletedAt" IS NULL AND \(.* OR .*\)$/);
  });

  it('does not include system-account workspaces for a different number', async () => {
    const { service, metadataDataSource } = buildService();

    await service.findWorkspaceIdsByWhatsappIdentifiers({
      phoneNumberId: '999999999999999',
    });

    const [query] = metadataDataSource.query.mock.calls[0];

    expect(query).not.toContain('"use_system_meta_account" IS TRUE');
  });
});
