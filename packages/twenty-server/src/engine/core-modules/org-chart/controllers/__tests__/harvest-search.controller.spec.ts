import { HarvestLinkedinService } from 'src/engine/core-modules/org-chart/services/harvest-linkedin.service';

import { HarvestSearchController } from '../harvest-search.controller';

describe('HarvestSearchController', () => {
  const createController = (geoIds: string[]) => {
    const searchSalesNavigatorCollection = jest.fn(async () => ({
      items: [],
      firstPage: 1,
      lastPage: 1,
      nextPage: null,
    }));
    // The real search logic (geo ids, empty-filter guard) on a stubbed
    // instance: only the provider calls are faked
    const harvestLinkedinService = Object.assign(
      Object.create(HarvestLinkedinService.prototype) as HarvestLinkedinService,
      {
        isConfigured: () => true,
        resolveGeoIds: jest.fn(async () => geoIds),
        searchSalesNavigatorCollection,
      },
    );

    return {
      controller: new HarvestSearchController(harvestLinkedinService as never),
      searchSalesNavigatorCollection,
    };
  };

  it('replaces a location with its resolved geo id', async () => {
    const { controller, searchSalesNavigatorCollection } = createController([
      '90009639',
    ]);

    await controller.searchLeads({
      searchParameters: { locations: 'Mumbai, Maharashtra, India' },
    });

    expect(searchSalesNavigatorCollection).toHaveBeenCalledWith(
      expect.objectContaining({
        query: { geoIds: '90009639' },
      }),
    );
  });

  it('keeps the location text when nothing resolves', async () => {
    const { controller, searchSalesNavigatorCollection } = createController([]);

    await controller.searchLeads({
      searchParameters: { locations: 'Nowhere In Particular' },
    });

    expect(searchSalesNavigatorCollection).toHaveBeenCalledWith(
      expect.objectContaining({
        query: { locations: 'Nowhere In Particular' },
      }),
    );
  });

  // Account search keeps its own location/geo keys: sending `locations` to
  // /linkedin/account-search drops the filter with no error
  it('resolves the company headquarter location to its geo id', async () => {
    const { controller, searchSalesNavigatorCollection } = createController([
      '90009639',
    ]);

    await controller.searchAccounts({
      searchParameters: { headquarterLocations: 'Mumbai, Maharashtra, India' },
    });

    expect(searchSalesNavigatorCollection).toHaveBeenCalledWith(
      expect.objectContaining({
        kind: 'accounts',
        query: { headquarterGeoIds: '90009639' },
      }),
    );
  });
});
