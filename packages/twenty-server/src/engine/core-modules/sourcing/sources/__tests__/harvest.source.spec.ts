import { HarvestSearchRefusedError } from 'src/engine/core-modules/org-chart/services/harvest-linkedin.service';
import { HarvestSource } from 'src/engine/core-modules/sourcing/sources/harvest.source';
import { SourcingQueryRefusedError } from 'src/engine/core-modules/sourcing/sources/sourcing-source.type';

const buildSource = () => {
  const harvestLinkedinService = {
    isConfigured: () => true,
    searchSalesNavigator: jest.fn(async () => ({
      items: [
        {
          id: 'lead-1',
          firstName: 'Asha',
          lastName: 'Rao',
          name: 'Asha Rao',
          position: 'CEO',
          linkedinUrl: 'https://www.linkedin.com/in/asha-rao',
          currentPositions: [{ companyName: 'Acme', title: 'CEO' }],
        },
      ],
      records: 1,
      costUsd: 0.004,
      paging: {
        firstPage: 1,
        lastPage: 1,
        nextPage: 2,
        totalElements: 412,
        totalPages: 17,
      },
      ignoredParameters: ['salary'],
    })),
  };

  return {
    source: new HarvestSource(harvestLinkedinService as never),
    harvestLinkedinService,
  };
};

const request = {
  entity: 'people' as const,
  query: { filters: { currentJobTitles: ['CEO'], salary: '1m' } },
  limit: 25,
  context: { workspaceId: 'workspace-1', projectId: 'project-1' },
};

describe('HarvestSource', () => {
  it('should run a lead search and report total, next page, cost and ignored filters', async () => {
    const { source, harvestLinkedinService } = buildSource();

    const page = await source.fetchPage({ ...request, pageToken: 2 });

    expect(harvestLinkedinService.searchSalesNavigator).toHaveBeenCalledWith({
      kind: 'leads',
      searchParameters: request.query.filters,
      page: 2,
      limit: 25,
    });
    expect(page.normalized.source).toBe('harvest');
    expect(page.normalized.entity).toBe('people');
    expect(page.providerTotal).toBe(412);
    expect(page.nextPageToken).toBe(2);
    expect(page.costUsd).toBe(0.004);
    expect(page.ignoredParameters).toEqual(['salary']);
  });

  it('should search accounts for companies', async () => {
    const { source, harvestLinkedinService } = buildSource();

    await source.fetchPage({ ...request, entity: 'company' });

    expect(harvestLinkedinService.searchSalesNavigator).toHaveBeenCalledWith(
      expect.objectContaining({ kind: 'accounts' }),
    );
  });

  it('should turn an empty filter set into a fixable refusal', async () => {
    const { source, harvestLinkedinService } = buildSource();

    harvestLinkedinService.searchSalesNavigator.mockRejectedValueOnce(
      new HarvestSearchRefusedError('no Harvest lead filter'),
    );

    await expect(source.fetchPage(request)).rejects.toBeInstanceOf(
      SourcingQueryRefusedError,
    );
  });
});
