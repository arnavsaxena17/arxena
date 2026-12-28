import { isNonEmptyString } from '@sniptt/guards';
import { z } from 'zod';

import { BRIGHT_DATA_SERP_COST_PER_REQUEST_USD } from 'src/engine/core-modules/bright-data/ludicrous/constants/bright-data-ludicrous-pricing.const';
import { type BrightDataSerpService } from 'src/engine/core-modules/bright-data/services/bright-data-serp.service';
import { MAX_GOOGLE_SERP_RESULT_LIMIT } from 'src/engine/core-modules/org-chart/utils/map-google-serp-organic.util';
import {
  type OutreachEntity,
  type OutreachRow,
} from 'src/engine/core-modules/outreach-command/rows/outreach-rows.types';
import { type NativeSearchTool } from 'src/engine/core-modules/sourcing/search-tools/native-search-tool.type';
import { PAID_SEARCH_RUN_FIELDS } from 'src/engine/core-modules/sourcing/search-tools/run-search-tool.util';
import {
  SourcingQueryRefusedError,
  type SourcingPage,
  type SourcingPageRequest,
} from 'src/engine/core-modules/sourcing/sources/sourcing-page.type';
import {
  fromSerpCompanyResult,
  fromSerpPeopleResult,
} from 'src/engine/core-modules/sourcing/sources/utils/serp-rows.util';

// Google stops giving useful pages well before this
export const SERP_MAX_RESULTS_PER_QUERY = 100;

// People rows come from LinkedIn profile results, company rows from LinkedIn
// company pages and company sites. Billed per request, 10 results a page.
const fetchGooglePage = async (
  service: BrightDataSerpService,
  request: SourcingPageRequest,
): Promise<SourcingPage> => {
  if (!service.isConfigured()) {
    throw new SourcingQueryRefusedError(
      'Google SERP is not configured (BRIGHT_DATA_API_KEY). Use another source.',
    );
  }

  const text = request.query.keywords ?? request.query.text;

  if (!isNonEmptyString(text)) {
    throw new SourcingQueryRefusedError('A Google search string is required.');
  }

  const start = typeof request.pageToken === 'number' ? request.pageToken : 0;
  const { items } = await service.searchGoogle(text.trim(), {
    limit: MAX_GOOGLE_SERP_RESULT_LIMIT,
    start,
  });
  const toRow =
    request.entity === 'company' ? fromSerpCompanyResult : fromSerpPeopleResult;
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
};

export const GoogleListInputZodSchema = z.strictObject({
  entity: z.enum(['people', 'company']).optional(),
  googleQuery: z
    .string()
    .optional()
    .describe(
      'The Google search string, operators included, e.g. site:linkedin.com/in "head of nursing" "Apollo Hospitals"',
    ),
  ...PAID_SEARCH_RUN_FIELDS,
});

export const buildGoogleSearchTools = (
  service: BrightDataSerpService,
): NativeSearchTool[] => [
  {
    name: 'search_google_list',
    description:
      'Read the web section of the sourcing skill before your first call. Run one Google search and add the people or companies it finds to the project tab. Billed per request of 10 results, about 100 per query. Returns counts, never rows; to read raw results use google_serp_search.',
    inputSchema: GoogleListInputZodSchema,
    reader: {
      sourceKey: 'serp',
      fetchPage: (request) => fetchGooglePage(service, request),
    },
    buildQuery: (fields) => {
      const { entity, googleQuery } = fields as {
        entity?: OutreachEntity;
        googleQuery?: string;
      };

      return entity === undefined || googleQuery === undefined
        ? { refusal: 'entity and googleQuery are both required.' }
        : { entity, query: { keywords: googleQuery } };
    },
    isConfigured: () => service.isConfigured(),
  },
];
