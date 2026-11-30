import { Injectable } from '@nestjs/common';

import { isNonEmptyString } from '@sniptt/guards';

import { BRIGHT_DATA_LUDICROUS_MAX_ROWS_PER_QUERY } from 'src/engine/core-modules/bright-data/ludicrous/constants/bright-data-ludicrous-pricing.const';
import {
  BrightDataBusinessSearchService,
  BrightDataFilterError,
} from 'src/engine/core-modules/bright-data/services/bright-data-business-search.service';
import {
  filterBrightDataDocumentsByDomain,
  filterBrightDataDocumentsByLinkedinUrl,
  parseBrightDataInstantLookupQuery,
} from 'src/engine/core-modules/bright-data/utils/bright-data-business-search.util';
import { fromBrightDataDocument } from 'src/engine/core-modules/outreach-command/rows/utils/outreach-rows-normalizers.util';
import {
  SourcingQueryRefusedError,
  type SourcingSource,
  type SourcingSourcePage,
  type SourcingSourcePageRequest,
} from 'src/engine/core-modules/sourcing/sources/sourcing-source.type';

// Instant takes one literal string; more than a probe is not what it is for
const INSTANT_MAX_ROWS = 25;

// Bright Data Business Search. Structured filters (titles, companies,
// countries, cities, industries, size, funding, founded, skills) run as a
// ludicrous query paged by offset; a website, LinkedIn URL or short literal
// runs as instant. Billed per returned record.
@Injectable()
export class BrightDataSource implements SourcingSource {
  readonly key = 'bright-data';

  constructor(
    private readonly brightDataBusinessSearchService: BrightDataBusinessSearchService,
  ) {}

  async fetchPage(
    request: SourcingSourcePageRequest,
  ): Promise<SourcingSourcePage> {
    if (!this.brightDataBusinessSearchService.isConfigured()) {
      throw new SourcingQueryRefusedError(
        'Bright Data is not configured (BRIGHT_DATA_API_KEY). Use another source.',
      );
    }

    const { query } = request;
    const literal = query.url ?? query.text ?? query.keywords;
    const instant =
      request.variant === 'instant' ||
      (query.filters === undefined && isNonEmptyString(literal));

    return instant
      ? this.fetchInstant(request, literal)
      : this.fetchFiltered(request);
  }

  private async fetchInstant(
    request: SourcingSourcePageRequest,
    literal: string | undefined,
  ): Promise<SourcingSourcePage> {
    if (!isNonEmptyString(literal)) {
      throw new SourcingQueryRefusedError(
        'Bright Data instant needs a literal: a website, a LinkedIn URL or a short string (query.url or query.text).',
      );
    }

    const query = literal.trim().slice(0, 200);
    const search = await this.brightDataBusinessSearchService.search({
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

    return this.toPage(request, result, literal, {
      variant: 'instant',
      offset: 0,
      paged: false,
    });
  }

  private async fetchFiltered(
    request: SourcingSourcePageRequest,
  ): Promise<SourcingSourcePage> {
    const offset =
      typeof request.pageToken === 'number' ? request.pageToken : 0;
    let result: Awaited<
      ReturnType<BrightDataBusinessSearchService['searchFilters']>
    >;

    try {
      result = await this.brightDataBusinessSearchService.searchFilters({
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

    return this.toPage(
      request,
      result,
      JSON.stringify(request.query.filters ?? {}),
      { variant: 'filters', offset, paged: true },
    );
  }

  private toPage(
    request: SourcingSourcePageRequest,
    result: Awaited<ReturnType<BrightDataBusinessSearchService['search']>>,
    label: string,
    {
      variant,
      offset,
      paged,
    }: { variant: string; offset: number; paged: boolean },
  ): SourcingSourcePage {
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
  }
}
