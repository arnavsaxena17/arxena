import { ArxenaToolProvider } from 'src/engine/core-modules/arxena-tools/providers/arxena-tool.provider';
import { SourcingService } from 'src/engine/core-modules/sourcing/sourcing.service';
import { type ToolProviderContext } from 'src/engine/core-modules/tool-provider/interfaces/tool-provider-context.type';

const buildProvider = () => {
  const arxenaMcpBridgeService = {
    callTool: jest.fn().mockResolvedValue({
      content: [{ type: 'text', text: '{"ok":true}' }],
    }),
    listTools: jest.fn().mockResolvedValue([
      {
        name: 'linkedin_unipile_get_own_profile',
        inputSchema: {
          type: 'object',
          properties: { accountId: { type: 'string' } },
        },
      },
    ]),
  };
  const twentyConfigService = { get: jest.fn().mockReturnValue(true) };
  const accessTokenService = {
    generateAccessToken: jest.fn().mockResolvedValue({ token: 'user-token' }),
  };
  const apiKeyService = {
    generateApiKeyToken: jest
      .fn()
      .mockResolvedValue({ token: 'api-key-token' }),
  };

  const sourcingLedgerService = {
    append: jest.fn(async () => undefined),
    read: jest.fn(async () => [
      {
        kind: 'brief',
        at: '2026-12-01T00:00:00.000Z',
        requestType: 'population',
        who: 'CEOs',
        criteria: [],
        assumptions: [],
      },
    ]),
  };
  const writeService = {
    write: jest.fn(
      async ({ rows }: { rows: unknown[]; projectId?: string }) => ({
        resultSetId: 'result-set-1',
        written: rows.length,
        total: rows.length,
        newRows: rows.length,
        alreadyOnTab: 0,
        writtenRowIds: [],
        summary: `${rows.length} new rows added to the people tab; 0 rows were already there. Report newRows, not the tab total.`,
      }),
    ),
  };

  const provider = new ArxenaToolProvider(
    arxenaMcpBridgeService as never,
    twentyConfigService as never,
    accessTokenService as never,
    apiKeyService as never,
    new SourcingService(sourcingLedgerService as never, writeService as never),
    { forContext: jest.fn(() => undefined) } as never,
    { listUnavailable: jest.fn(async () => new Set()) } as never,
  );

  return {
    provider,
    sourcingLedgerService,
    writeService,
    arxenaMcpBridgeService,
    accessTokenService,
    apiKeyService,
  };
};

const apiKeyContext = {
  workspaceId: 'workspace-id',
  projectId: 'project-1',
  authContext: { type: 'apiKey', apiKey: { id: 'api-key-id' } },
} as unknown as ToolProviderContext;

describe('ArxenaToolProvider token resolution', () => {
  it('should mint a token from the api key id for api key sessions', async () => {
    const { provider, arxenaMcpBridgeService, apiKeyService } = buildProvider();

    const output = await provider.executeStaticTool(
      'linkedin_unipile_get_own_profile',
      {},
      apiKeyContext,
    );

    expect(apiKeyService.generateApiKeyToken).toHaveBeenCalledWith(
      'workspace-id',
      'api-key-id',
    );
    expect(arxenaMcpBridgeService.callTool).toHaveBeenCalledWith(
      'api-key-token',
      undefined,
      'linkedin_unipile_get_own_profile',
      {},
      undefined,
    );
    expect(output.success).toBe(true);
  });

  it('should load real input schemas for api key sessions', async () => {
    const { provider } = buildProvider();

    const descriptors = await provider.generateDescriptors(apiKeyContext);
    const own = descriptors.find(
      (descriptor) => descriptor.name === 'linkedin_unipile_get_own_profile',
    ) as { inputSchema?: { properties?: Record<string, unknown> } };

    expect(own.inputSchema?.properties).toHaveProperty('accountId');
  });

  it('should use a user access token for user sessions', async () => {
    const { provider, accessTokenService, apiKeyService } = buildProvider();

    await provider.executeStaticTool('linkedin_unipile_get_own_profile', {}, {
      workspaceId: 'workspace-id',
      userId: 'user-id',
    } as ToolProviderContext);

    expect(accessTokenService.generateAccessToken).toHaveBeenCalled();
    expect(apiKeyService.generateApiKeyToken).not.toHaveBeenCalled();
  });

  it('should fail with UNAUTHORIZED when no identity is available', async () => {
    const { provider } = buildProvider();

    const output = await provider.executeStaticTool(
      'linkedin_unipile_get_own_profile',
      {},
      { workspaceId: 'workspace-id' } as ToolProviderContext,
    );

    expect(output.error).toBe('UNAUTHORIZED');
  });

  it('should pass the actor workspace member id, not the user workspace id', async () => {
    const { provider, arxenaMcpBridgeService } = buildProvider();
    const userContext = {
      workspaceId: 'workspace-id',
      userId: 'user-id',
      userWorkspaceId: 'user-workspace-id',
      actorContext: { workspaceMemberId: 'workspace-member-id' },
    } as unknown as ToolProviderContext;

    await provider.executeStaticTool(
      'linkedin_unipile_get_own_profile',
      {},
      userContext,
    );

    expect(arxenaMcpBridgeService.callTool).toHaveBeenCalledWith(
      'user-token',
      'workspace-member-id',
      'linkedin_unipile_get_own_profile',
      {},
      undefined,
    );
  });

  it('should pass no member id when the actor has none', async () => {
    const { provider, arxenaMcpBridgeService } = buildProvider();
    const userContext = {
      workspaceId: 'workspace-id',
      userId: 'user-id',
      userWorkspaceId: 'user-workspace-id',
      actorContext: { workspaceMemberId: null },
    } as unknown as ToolProviderContext;

    await provider.executeStaticTool(
      'linkedin_unipile_get_own_profile',
      {},
      userContext,
    );

    expect(arxenaMcpBridgeService.callTool).toHaveBeenCalledWith(
      'user-token',
      undefined,
      'linkedin_unipile_get_own_profile',
      {},
      undefined,
    );
  });
});

describe('ArxenaToolProvider tab routing', () => {
  const linkedinItems = Array.from({ length: 5 }, (_, index) => ({
    id: `member-${index}`,
    name: `Person ${index}`,
    headline: `CEO at Company ${index}`,
    location: 'Mumbai',
    public_profile_url: `https://www.linkedin.com/in/person-${index}`,
    current_positions: [{ role: 'CEO', company: `Company ${index}` }],
  }));

  it('should page a LinkedIn search through the tab and return counts', async () => {
    const { provider, arxenaMcpBridgeService, writeService } = buildProvider();

    arxenaMcpBridgeService.callTool.mockResolvedValueOnce({
      content: [
        {
          type: 'text',
          text: JSON.stringify({
            items: linkedinItems,
            paging: { total_count: 5 },
            config: { params: { category: 'people', keywords: 'ceo' } },
          }),
        },
      ],
    });

    const output = await provider.executeStaticTool(
      'search_linkedin_classic_people',
      { keywords: 'ceo', want: 5 },
      apiKeyContext,
    );

    expect(arxenaMcpBridgeService.callTool).toHaveBeenCalledWith(
      'api-key-token',
      undefined,
      'search_linkedin_classic_people',
      { keywords: 'ceo', limit: 5 },
      undefined,
    );
    expect(writeService.write).toHaveBeenCalledTimes(1);
    expect(output.result).toMatchObject({ newRows: 5, providerTotal: 5 });
    expect(JSON.stringify(output)).not.toContain('Person 1');
  });

  it('should refuse an unknown search field before calling LinkedIn', async () => {
    const { provider, arxenaMcpBridgeService } = buildProvider();

    const output = await provider.executeStaticTool(
      'search_linkedin_classic_people',
      { job_title: 'ceo' },
      apiKeyContext,
    );

    expect(output.success).toBe(false);
    expect(output.error).toContain('advanced_keywords');
    expect(arxenaMcpBridgeService.callTool).not.toHaveBeenCalled();
  });

  it('should leave output untouched for tools that are not search sources', async () => {
    const { provider, arxenaMcpBridgeService, writeService } = buildProvider();

    arxenaMcpBridgeService.callTool.mockResolvedValueOnce({
      content: [
        { type: 'text', text: JSON.stringify({ items: linkedinItems }) },
      ],
    });

    const output = await provider.executeStaticTool(
      'linkedin_unipile_get_own_profile',
      {},
      apiKeyContext,
    );

    expect(writeService.write).not.toHaveBeenCalled();
    expect(JSON.stringify(output)).toContain('Person 1');
  });
});
