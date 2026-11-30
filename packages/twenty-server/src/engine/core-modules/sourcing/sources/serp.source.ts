import { Injectable } from '@nestjs/common';

import { isNonEmptyString } from '@sniptt/guards';

import { BRIGHT_DATA_SERP_COST_PER_REQUEST_USD } from 'src/engine/core-modules/bright-data/ludicrous/constants/bright-data-ludicrous-pricing.const';
import { BrightDataSerpService } from 'src/engine/core-modules/bright-data/services/bright-data-serp.service';
import { MAX_GOOGLE_SERP_RESULT_LIMIT } from 'src/engine/core-modules/org-chart/utils/map-google-serp-organic.util';
import { type OutreachRow } from 'src/engine/core-modules/outreach-command/rows/outreach-rows.types';
import {
  SourcingQueryRefusedError,
  type SourcingSource,
  type SourcingSourcePage,
  type SourcingSourcePageRequest,
} from 'src/engine/core-modules/sourcing/sources/sourcing-source.type';
import {
  fromSerpCompanyResult,
  fromSerpPeopleResult,
} from 'src/engine/core-modules/sourcing/sources/utils/serp-rows.util';

// Google stops giving useful pages well before this
export const SERP_MAX_RESULTS_PER_QUERY = 100;

// Google through Bright Data's SERP API. The agent writes the Google query
// itself (site:, quotes, OR); people rows come from LinkedIn profile
// results, company rows from LinkedIn company pages and company sites.
// Billed per request, 10 results a page.
@Injectable()
export class SerpSource implements SourcingSource {
  readonly key = 'serp';

  constructor(private readonly brightDataSerpService: BrightDataSerpService) {}

  async fetchPage(
    request: SourcingSourcePageRequest,
  ): Promise<SourcingSourcePage> {
    if (!this.brightDataSerpService.isConfigured()) {
      throw new SourcingQueryRefusedError(
        'Google SERP is not configured (BRIGHT_DATA_API_KEY). Use another source.',
      );
    }

    const text = request.query.keywords ?? request.query.text;

    if (!isNonEmptyString(text)) {
      throw new SourcingQueryRefusedError(
        'A SERP query needs a Google search string in query.keywords, e.g. site:linkedin.com/in "plant head" "Clariant".',
      );
    }

    const start = typeof request.pageToken === 'number' ? request.pageToken : 0;
    const { items } = await this.brightDataSerpService.searchGoogle(
      text.trim(),
      { limit: MAX_GOOGLE_SERP_RESULT_LIMIT, start },
    );
    const toRow =
      request.entity === 'company'
        ? fromSerpCompanyResult
        : fromSerpPeopleResult;
    const rows = items
      .map(toRow)
      .filter((row): row is OutreachRow => row !== null);
    const nextStart = start + MAX_GOOGLE_SERP_RESULT_LIMIT;

    return {
      normalized: {
        entity: request.entity,
        source: 'serp',
        rows,
        signatureArgs: { query: text },
        label: text,
        spentUsd: BRIGHT_DATA_SERP_COST_PER_REQUEST_USD,
      },
      // Google gives no reliable total
      providerTotal: null,
      ...(items.length >= MAX_GOOGLE_SERP_RESULT_LIMIT &&
        nextStart < SERP_MAX_RESULTS_PER_QUERY && { nextPageToken: nextStart }),
      costUsd: BRIGHT_DATA_SERP_COST_PER_REQUEST_USD,
    };
  }
}
