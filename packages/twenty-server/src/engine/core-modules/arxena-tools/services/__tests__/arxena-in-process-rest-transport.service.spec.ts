import { OutreachTabTool } from 'src/engine/core-modules/tool/tools/outreach-tab-tool/outreach-tab-tool';
import { HarvestLinkedinService } from 'src/engine/core-modules/org-chart/services/harvest-linkedin.service';
import { ArxenaInProcessRestTransportService } from 'src/engine/core-modules/arxena-tools/services/arxena-in-process-rest-transport.service';

const CONTEXT = {
  workspaceId: 'workspace-id',
  userId: 'user-id',
  userWorkspaceId: 'user-workspace-id',
};

const buildService = () => {
  const harvestService = {
    isConfigured: () => true,
    searchSalesNavigator: jest.fn(async () => ({ items: [] })),
  };
  const tabTool = {
    execute: jest.fn(async () => ({ success: true, message: 'tab' })),
  };
  const moduleRef = {
    get: jest.fn((token: unknown) =>
      token === HarvestLinkedinService ? harvestService : tabTool,
    ),
  };

  return {
    harvestService,
    tabTool,
    service: new ArxenaInProcessRestTransportService(moduleRef as never),
  };
};

describe('ArxenaInProcessRestTransportService', () => {
  afterEach(() => {
    delete process.env.ARXENA_IN_PROCESS_TOOLS;
  });

  it('should answer a Harvest lead search by calling the service', async () => {
    const { service, harvestService } = buildService();

    const outcome = await service.forContext(CONTEXT)!({
      method: 'POST',
      pathPrefix: 'harvest-search',
      endpoint: 'leads',
      body: { currentJobTitles: ['CEO'], page: 2, limit: 25 },
    });

    expect(outcome).toEqual({ handled: true, data: { items: [] } });
    expect(harvestService.searchSalesNavigator).toHaveBeenCalledWith(
      expect.objectContaining({ kind: 'leads' }),
    );
  });

  it('should answer export_or_dedupe_project_tab by calling the tool', async () => {
    const { service, tabTool } = buildService();

    await service.forContext(CONTEXT)!({
      method: 'POST',
      pathPrefix: 'export-or-dedupe-project-tab',
      endpoint: 'run',
      body: { action: 'export', tab: 'companies' },
    });

    expect(tabTool.execute).toHaveBeenCalledWith(
      { action: 'export', tab: 'companies' },
      CONTEXT,
    );
  });

  it('should leave other routes to HTTP', async () => {
    const { service } = buildService();

    await expect(
      service.forContext(CONTEXT)!({
        method: 'POST',
        pathPrefix: 'candidate-sourcing',
        endpoint: 'upload-profiles-to-crm',
        body: {},
      }),
    ).resolves.toEqual({ handled: false });
  });

  it('should not answer a GET on a route registered for POST', async () => {
    const { service } = buildService();

    await expect(
      service.forContext(CONTEXT)!({
        method: 'GET',
        pathPrefix: 'export-or-dedupe-project-tab',
        endpoint: 'run',
      }),
    ).resolves.toEqual({ handled: false });
  });

  it('should return no transport when switched off', () => {
    process.env.ARXENA_IN_PROCESS_TOOLS = 'false';

    expect(buildService().service.forContext(CONTEXT)).toBeUndefined();
  });
});
