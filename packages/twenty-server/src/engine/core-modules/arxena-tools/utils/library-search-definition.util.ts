import { isNonEmptyString } from '@sniptt/guards';

import {
  LIBRARY_SEARCH_TOOL_SCHEMAS,
  type LibrarySearchToolName,
} from 'src/engine/core-modules/arxena-tools/library/schemas';
import {
  HARVEST_FUNCTION_ID_BY_NAME,
  normalizeHarvestFilterLabel,
  resolveHarvestIndustryIds,
  resolveHarvestSeniorityLevelIds,
} from 'src/engine/core-modules/candidate-search/constants/harvest-filter-ids';
import { type LinkedInSeniorityType } from 'src/engine/core-modules/linkedin-search/types/linkedin-search-parameter.type';
import {
  classifyLinkedInSearchUrl,
  extractSalesNavigatorAccountListId,
} from 'src/engine/core-modules/linkedin-search/utils/classify-linkedin-search-url.util';
import {
  buildEmptyTabShape,
  normalizeToolOutputToTabRows,
} from 'src/engine/core-modules/outreach-command/rows/utils/outreach-rows-normalizers.util';
import {
  SOURCING_SEARCH_TOOLS,
  type SourcingSearchToolSpec,
} from 'src/engine/core-modules/sourcing/constants/sourcing-search-tools.const';
import {
  type SearchToolDefinition,
  type SearchToolQuery,
} from 'src/engine/core-modules/sourcing/search-tools/run-search-tool.util';
import {
  type SourcingPage,
  type SourcingPageRequest,
  type SourcingQuery,
  SourcingQueryRefusedError,
} from 'src/engine/core-modules/sourcing/sources/sourcing-page.type';

type HandlerResult = { parsed: object; text: string; isError: boolean };

type CallHandler = (
  toolName: string,
  args: Record<string, unknown>,
) => Promise<HandlerResult>;

type LibraryPage = {
  cursor?: string | null;
  paging?: {
    total_count?: number;
    totalElements?: number;
    nextPage?: number | null;
  };
  costUsd?: number;
  ignoredParameters?: string[];
  resolvedNames?: string[];
};

const linkedinUrlQuery = (
  url: string,
  spec: SourcingSearchToolSpec,
): SearchToolQuery => {
  const listId = extractSalesNavigatorAccountListId(url);

  if (
    listId !== null &&
    spec.name === 'search_linkedin_sales_navigator_companies'
  ) {
    return { query: { filters: { account_lists: { include: [listId] } } } };
  }

  const classified = classifyLinkedInSearchUrl(url);

  if (classified === null) {
    return {
      refusal:
        'url is not a LinkedIn search or lead list address. Use the search fields instead.',
    };
  }

  const entity = classified.category === 'people' ? 'people' : 'company';

  if (entity === spec.entity && classified.product === spec.variant) {
    return { query: { url: classified.url } };
  }

  const owner = SOURCING_SEARCH_TOOLS.find(
    (tool) =>
      tool.sourceKey === 'linkedin' &&
      tool.entity === entity &&
      tool.variant === classified.product,
  );

  return { refusal: `That url belongs to ${owner?.name ?? 'another tool'}.` };
};

const buildLinkedinQuery = (
  { account_id, ...fields }: Record<string, unknown>,
  spec: SourcingSearchToolSpec,
): SearchToolQuery => {
  const request = buildLinkedinSearch(fields, spec);

  // Saved with the query: a cursor only works on the account that started it
  return 'refusal' in request || !isNonEmptyString(account_id)
    ? request
    : { ...request, query: { ...request.query, accountId: account_id } };
};

const buildLinkedinSearch = (
  { url, ...filters }: Record<string, unknown>,
  spec: SourcingSearchToolSpec,
): SearchToolQuery => {
  const hasFilters = Object.keys(filters).length > 0;

  if (!isNonEmptyString(url)) {
    return hasFilters
      ? { query: { filters } }
      : { refusal: 'Give at least one search field, or a url.' };
  }

  return hasFilters
    ? { refusal: 'url is a whole search. Send it without other search fields.' }
    : linkedinUrlQuery(url, spec);
};

// Harvest takes industries, functions and seniority as ids. A name it does
// not have is refused: a dropped filter would silently widen a paid search.
const buildHarvestQuery = (
  fields: Record<string, unknown>,
): SearchToolQuery => {
  const { industries, excludeIndustries, functions, seniority, ...rest } =
    fields as {
      industries?: string[];
      excludeIndustries?: string[];
      functions?: string[];
      seniority?: LinkedInSeniorityType[];
    } & Record<string, unknown>;

  if (Object.keys(fields).length === 0) {
    return { refusal: 'Give at least one search field.' };
  }

  if (fields.salesNavUrl !== undefined && Object.keys(fields).length > 1) {
    return {
      refusal:
        'salesNavUrl is a whole search. Send it without other search fields.',
    };
  }

  const industryIds = resolveHarvestIndustryIds(industries);
  const excludeIndustryIds = resolveHarvestIndustryIds(excludeIndustries);
  const functionIds = (functions ?? []).map((name) => ({
    name,
    id: HARVEST_FUNCTION_ID_BY_NAME[normalizeHarvestFilterLabel(name)],
  }));
  const unknown = [
    ...[...industryIds.unresolved, ...excludeIndustryIds.unresolved].map(
      ({ label }) => `industry "${label}"`,
    ),
    ...functionIds
      .filter(({ id }) => id === undefined)
      .map(({ name }) => `function "${name}"`),
  ];

  if (unknown.length > 0) {
    return {
      refusal: `Harvest does not know ${unknown.join(', ')}. Use LinkedIn's own industry names; functions are ${Object.keys(HARVEST_FUNCTION_ID_BY_NAME).join(', ')}.`,
    };
  }

  return {
    query: {
      filters: {
        ...rest,
        ...(industryIds.ids.length > 0 && { industryIds: industryIds.ids }),
        ...(excludeIndustryIds.ids.length > 0 && {
          excludeIndustryIds: excludeIndustryIds.ids,
        }),
        ...(functionIds.length > 0 && {
          functionIds: functionIds.map(({ id }) => id),
        }),
        ...(seniority !== undefined && {
          seniorityLevelIds: resolveHarvestSeniorityLevelIds(seniority).ids,
        }),
      },
    },
  };
};

const handlerFilters = (
  query: SourcingQuery,
  sourceKey: string,
): Record<string, unknown> => {
  if (isNonEmptyString(query.url)) {
    return { url: query.url };
  }

  // Queries saved before these tools existed may hold bare keywords
  return (
    query.filters ??
    (isNonEmptyString(query.keywords)
      ? sourceKey === 'harvest'
        ? { search: query.keywords }
        : { keywords: query.keywords }
      : {})
  );
};

// A 400 is about the query, so the model can fix it; anything else is the
// provider failing. HTTP answers wrap the message in JSON.
const refusalIn = (errorText: string): string | undefined => {
  const body = /failed: 400 ([\s\S]*)$/.exec(errorText)?.[1];

  if (body === undefined) {
    return undefined;
  }

  try {
    const { message } = JSON.parse(body) as { message?: unknown };

    return typeof message === 'string' ? message : body;
  } catch {
    return body;
  }
};

const fetchLibraryPage = async (
  spec: SourcingSearchToolSpec,
  request: SourcingPageRequest,
  callHandler: CallHandler,
): Promise<SourcingPage> => {
  const { entity, query, pageToken, limit } = request;
  const { parsed, text, isError } = await callHandler(spec.name, {
    ...(typeof pageToken === 'string'
      ? { cursor: pageToken }
      : handlerFilters(query, spec.sourceKey)),
    ...(typeof pageToken === 'number' && { page: pageToken }),
    ...(query.accountId !== undefined && { account_id: query.accountId }),
    limit,
  });

  if (isError) {
    const refusal = refusalIn(text);

    throw refusal === undefined
      ? new Error(text)
      : new SourcingQueryRefusedError(refusal);
  }

  const page = parsed as LibraryPage;
  const args = { searchParameters: query.filters, ...query };
  const nextPageToken = isNonEmptyString(page.cursor)
    ? page.cursor
    : (page.paging?.nextPage ?? undefined);

  return {
    normalized: normalizeToolOutputToTabRows(spec.name, args, parsed) ??
      buildEmptyTabShape(spec.name, args, parsed) ?? {
        entity,
        source: spec.sourceKey === 'harvest' ? 'harvest' : 'linkedin',
        rows: [],
        signatureArgs: args,
        label: '',
      },
    providerTotal:
      page.paging?.total_count ?? page.paging?.totalElements ?? null,
    ...(nextPageToken !== undefined && { nextPageToken }),
    costUsd: page.costUsd ?? 0,
    ...(spec.variant !== undefined && { variant: spec.variant }),
    ...(page.ignoredParameters !== undefined && {
      ignoredParameters: page.ignoredParameters,
    }),
    ...(page.resolvedNames !== undefined && {
      resolvedNames: page.resolvedNames,
    }),
  };
};

// Runs a library LinkedIn or Harvest search through SourcingService: the
// library handler reads each page
export const buildLibrarySearchDefinition = (
  name: LibrarySearchToolName,
  callHandler: CallHandler,
): SearchToolDefinition => {
  const spec: SourcingSearchToolSpec = SOURCING_SEARCH_TOOLS.find(
    (tool) => tool.name === name,
  )!;

  return {
    name,
    inputSchema: LIBRARY_SEARCH_TOOL_SCHEMAS[name],
    reader: {
      sourceKey: spec.sourceKey,
      entity: spec.entity,
      variant: spec.variant,
      fetchPage: (request) => fetchLibraryPage(spec, request, callHandler),
    },
    buildQuery: (fields) =>
      spec.sourceKey === 'harvest'
        ? buildHarvestQuery(fields)
        : buildLinkedinQuery(fields, spec),
  };
};
