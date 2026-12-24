import { isNonEmptyString } from '@sniptt/guards';
import { z } from 'zod';

import { BRIGHT_DATA_LUDICROUS_MAX_ROWS_PER_QUERY } from 'src/engine/core-modules/bright-data/ludicrous/constants/bright-data-ludicrous-pricing.const';
import { brightDataLudicrousShardFilterSchema } from 'src/engine/core-modules/bright-data/ludicrous/schemas/bright-data-ludicrous-plan-llm.schema';
import {
  type BrightDataBusinessSearchService,
  BrightDataFilterError,
} from 'src/engine/core-modules/bright-data/services/bright-data-business-search.service';
import {
  filterBrightDataDocumentsByDomain,
  filterBrightDataDocumentsByLinkedinUrl,
  parseBrightDataInstantLookupQuery,
} from 'src/engine/core-modules/bright-data/utils/bright-data-business-search.util';
import { type OutreachEntity } from 'src/engine/core-modules/outreach-command/rows/outreach-rows.types';
import { fromBrightDataDocument } from 'src/engine/core-modules/outreach-command/rows/utils/outreach-rows-normalizers.util';
import { type NativeSearchTool } from 'src/engine/core-modules/sourcing/search-tools/native-search-tool.type';
import {
  PAID_SEARCH_RUN_FIELDS,
  type SearchToolQuery,
} from 'src/engine/core-modules/sourcing/search-tools/run-search-tool.util';
import {
  SourcingQueryRefusedError,
  type SourcingPage,
  type SourcingPageReader,
  type SourcingPageRequest,
} from 'src/engine/core-modules/sourcing/sources/sourcing-page.type';

// Instant takes one literal string; more than a probe is not what it is for
const INSTANT_MAX_ROWS = 25;

const toPage = (
  request: SourcingPageRequest,
  result: Awaited<ReturnType<BrightDataBusinessSearchService['search']>>,
  label: string,
  {
    variant,
    offset,
    paged,
  }: { variant: string; offset: number; paged: boolean },
): SourcingPage => {
  const rows = result.documents
    .map((document) => fromBrightDataDocument(request.entity, document))
    .filter((row): row is NonNullable<typeof row> => row !== null);
  const nextOffset = offset + result.documents.length;
  const reachable = Math.min(
    result.matched,
    BRIGHT_DATA_LUDICROUS_MAX_ROWS_PER_QUERY,
  );
  // A replayed answer made no provider request, so it cost nothing
  const costUsd = result.fromCache ? 0 : result.costUsd;

  return {
    normalized: {
      entity: request.entity,
      source: 'bright_data',
      rows,
      signatureArgs: { variant, query: request.query },
      label,
      spentUsd: costUsd,
    },
    providerTotal: result.matched,
    ...(paged &&
      result.documents.length > 0 &&
      nextOffset < reachable && { nextPageToken: nextOffset }),
    costUsd,
    variant,
  };
};

const fetchInstant = async (
  service: BrightDataBusinessSearchService,
  request: SourcingPageRequest,
): Promise<SourcingPage> => {
  // Lookups saved before this tool may hold the literal under another key
  const literal =
    request.query.text ?? request.query.url ?? request.query.keywords;

  if (!isNonEmptyString(literal)) {
    throw new SourcingQueryRefusedError(
      'Bright Data instant needs a literal: a website, a LinkedIn URL or a short name.',
    );
  }

  const query = literal.trim().slice(0, 200);
  const search = await service.search({
    entity: request.entity,
    mode: 'instant',
    query,
    limit: Math.min(request.limit, INSTANT_MAX_ROWS),
    workspaceId: request.context.workspaceId,
  });
  // A website or LinkedIn URL names one entity: instant ranks by tokens, so
  // the fuzzy neighbours are cut and only the exact match is kept
  const lookup = parseBrightDataInstantLookupQuery(request.entity, query);
  const result =
    lookup === null
      ? search
      : {
          ...search,
          documents:
            lookup.kind === 'domain'
              ? filterBrightDataDocumentsByDomain(
                  search.documents,
                  lookup.domainHost,
                )
              : filterBrightDataDocumentsByLinkedinUrl(
                  search.documents,
                  lookup.linkedinUrlKey,
                ),
        };

  return toPage(request, result, literal, {
    variant: 'instant',
    offset: 0,
    paged: false,
  });
};

const fetchFiltered = async (
  service: BrightDataBusinessSearchService,
  request: SourcingPageRequest,
): Promise<SourcingPage> => {
  const offset = typeof request.pageToken === 'number' ? request.pageToken : 0;
  let result: Awaited<
    ReturnType<BrightDataBusinessSearchService['searchFilters']>
  >;

  try {
    result = await service.searchFilters({
      entity: request.entity,
      filters: request.query.filters ?? {},
      limit: request.limit,
      offset,
      workspaceId: request.context.workspaceId,
      projectId: request.context.projectId,
    });
  } catch (error) {
    if (error instanceof BrightDataFilterError) {
      throw new SourcingQueryRefusedError(error.message);
    }

    throw error;
  }

  return toPage(request, result, JSON.stringify(request.query.filters ?? {}), {
    variant: 'filters',
    offset,
    paged: true,
  });
};

// Shared with the workflow action, which runs its older inputs through the
// same reader
export const brightDataReader = (
  service: BrightDataBusinessSearchService,
  {
    entity,
    variant,
  }: { entity?: OutreachEntity; variant: 'filters' | 'instant' },
): SourcingPageReader => ({
  sourceKey: 'bright-data',
  variant,
  ...(entity !== undefined && { entity }),
  fetchPage: async (request) => {
    if (!service.isConfigured()) {
      throw new SourcingQueryRefusedError(
        'Bright Data is not configured (BRIGHT_DATA_API_KEY). Use another source.',
      );
    }

    return variant === 'instant'
      ? fetchInstant(service, request)
      : fetchFiltered(service, request);
  },
});

const filterFields = brightDataLudicrousShardFilterSchema.partial().shape;

export const BrightDataPeopleInputZodSchema = z.strictObject({
  titles: filterFields.titles.describe(
    'Equivalent current job titles, one per entry, no AND/OR/quotes. A person matches when any one title has all its words.',
  ),
  excludeTitleWords: filterFields.excludeTitleWords,
  booleanTitleExpression: filterFields.booleanTitleExpression.describe(
    'A Boolean title string the user wrote, verbatim. Use it instead of titles, never with it.',
  ),
  companyNames: filterFields.companyNames.describe('Current employer names'),
  industries: filterFields.industries.describe(
    "The current employer's industry, as LinkedIn names it",
  ),
  skills: filterFields.skills,
  specialtiesAny: filterFields.specialtiesAny.describe(
    'Phrases to find in the about text, skills or anywhere on the profile. A person matches on any one.',
  ),
  countryCodes: filterFields.countryCodes,
  cities: filterFields.cities,
  ...PAID_SEARCH_RUN_FIELDS,
});

export const BrightDataCompaniesInputZodSchema = z.strictObject({
  industries: filterFields.industries,
  specialtiesAny: filterFields.specialtiesAny.describe(
    'What the company does, as phrases to find in its about text or specialties. A company matches on any one.',
  ),
  companyNames: filterFields.companyNames.describe('Company names'),
  countryCodes: filterFields.countryCodes.describe(
    'Countries where it has an office, ISO 3166-1 alpha-2, e.g. IN, US, GB (never UK)',
  ),
  cities: filterFields.cities.describe('Headquarters city names'),
  organizationTypes: filterFields.organizationTypes,
  fundingStages: filterFields.fundingStages,
  sizeBuckets: filterFields.sizeBuckets.describe(
    'Employee size bands, by the number each band starts at: "51" is 51-200',
  ),
  foundedFrom: filterFields.foundedFrom,
  foundedTo: filterFields.foundedTo,
  ...PAID_SEARCH_RUN_FIELDS,
});

export const BrightDataLookupInputZodSchema = z.strictObject({
  entity: z.enum(['people', 'company']).optional(),
  lookup: z
    .string()
    .max(200)
    .optional()
    .describe(
      'One website (stripe.com), one LinkedIn URL, or one short name. Not a sentence.',
    ),
  ...PAID_SEARCH_RUN_FIELDS,
});

const buildFilterQuery = (fields: Record<string, unknown>): SearchToolQuery =>
  Object.keys(fields).length === 0
    ? { refusal: 'Give at least one search field.' }
    : isNonEmptyString(fields.booleanTitleExpression) &&
        fields.titles !== undefined
      ? {
          refusal:
            'booleanTitleExpression replaces titles; send only one of them.',
        }
      : fields.excludeTitleWords !== undefined && fields.titles === undefined
        ? {
            // Bright Data applies the exclusions to the titles only
            refusal: 'excludeTitleWords narrows titles; send titles with it.',
          }
        : { query: { filters: fields } };

export const buildBrightDataSearchTools = (
  service: BrightDataBusinessSearchService,
): NativeSearchTool[] => {
  const isConfigured = () => service.isConfigured();

  return [
    {
      name: 'search_bright_data_people',
      description:
        "Read the bright-data section of the sourcing skill before your first call. Search Bright Data's LinkedIn-derived people by title, employer, industry, skill and place. $0.002 per record, 1,100 per query. Writes the People tab and returns counts, never rows.",
      inputSchema: BrightDataPeopleInputZodSchema,
      reader: brightDataReader(service, {
        entity: 'people',
        variant: 'filters',
      }),
      buildQuery: buildFilterQuery,
      isConfigured,
    },
    {
      name: 'search_bright_data_companies',
      description:
        "Read the bright-data section of the sourcing skill before your first call. Search Bright Data's LinkedIn-derived companies by industry, specialty, place, size, funding and founding year. $0.002 per record, 1,100 per query. Writes the Companies tab and returns counts, never rows.",
      inputSchema: BrightDataCompaniesInputZodSchema,
      reader: brightDataReader(service, {
        entity: 'company',
        variant: 'filters',
      }),
      buildQuery: buildFilterQuery,
      isConfigured,
    },
    {
      name: 'lookup_bright_data',
      description:
        'Read the bright-data section of the sourcing skill before your first call. Look up one known company or person by website, LinkedIn URL or name. $0.002 per record, one page. A website or URL keeps only the exact match. Writes the project tab.',
      inputSchema: BrightDataLookupInputZodSchema,
      reader: brightDataReader(service, { variant: 'instant' }),
      buildQuery: (fields) => {
        const { entity, lookup } = fields as {
          entity?: OutreachEntity;
          lookup?: string;
        };

        return entity === undefined || !isNonEmptyString(lookup?.trim())
          ? { refusal: 'entity and lookup are both required.' }
          : { entity, query: { text: lookup } };
      },
      isConfigured,
    },
  ];
};
