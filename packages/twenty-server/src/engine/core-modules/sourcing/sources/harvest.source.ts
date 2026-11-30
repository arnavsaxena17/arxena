import { Injectable } from '@nestjs/common';

import {
  HarvestLinkedinService,
  HarvestSearchRefusedError,
} from 'src/engine/core-modules/org-chart/services/harvest-linkedin.service';
import {
  SourcingQueryRefusedError,
  type SourcingSource,
  type SourcingSourcePage,
  type SourcingSourcePageRequest,
} from 'src/engine/core-modules/sourcing/sources/sourcing-source.type';
import { normalizeSourcePage } from 'src/engine/core-modules/sourcing/sources/utils/normalize-source-page.util';

// Sales Navigator lead and account filters through Harvest's own accounts: no
// LinkedIn seat needed, billed per record, 2,500 results a search.
@Injectable()
export class HarvestSource implements SourcingSource {
  readonly key = 'harvest';

  constructor(
    private readonly harvestLinkedinService: HarvestLinkedinService,
  ) {}

  async fetchPage(
    request: SourcingSourcePageRequest,
  ): Promise<SourcingSourcePage> {
    const { entity, query, limit, pageToken } = request;

    if (!this.harvestLinkedinService.isConfigured()) {
      throw new SourcingQueryRefusedError(
        'Harvest is not configured (HARVEST_API_KEY). Use another source.',
      );
    }

    const searchParameters =
      query.filters ??
      (query.keywords !== undefined ? { search: query.keywords } : undefined);

    if (searchParameters === undefined) {
      throw new SourcingQueryRefusedError(
        'A Harvest query needs filters (Sales Navigator searchParameters) or keywords.',
      );
    }

    const kind = entity === 'company' ? 'accounts' : 'leads';
    const page = typeof pageToken === 'number' ? pageToken : undefined;

    try {
      const result = await this.harvestLinkedinService.searchSalesNavigator({
        kind,
        searchParameters,
        page,
        limit,
      });

      return {
        normalized: normalizeSourcePage({
          normalizerKey:
            kind === 'accounts'
              ? 'search_harvest_accounts'
              : 'search_harvest_leads',
          args: { searchParameters },
          raw: result,
          entity,
          source: 'harvest',
        }),
        providerTotal: result.paging.totalElements ?? null,
        ...(result.paging.nextPage !== null && {
          nextPageToken: result.paging.nextPage,
        }),
        costUsd: result.costUsd,
        ...(result.ignoredParameters !== undefined && {
          ignoredParameters: result.ignoredParameters,
        }),
      };
    } catch (error) {
      if (error instanceof HarvestSearchRefusedError) {
        throw new SourcingQueryRefusedError(error.message);
      }

      throw error;
    }
  }
}
