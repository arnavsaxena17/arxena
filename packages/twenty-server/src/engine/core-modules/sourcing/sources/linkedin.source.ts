import { Injectable } from '@nestjs/common';

import { isNonEmptyString } from '@sniptt/guards';
import { type LinkedInSearchType } from 'twenty-shared';

import { LinkedInSearchService } from 'src/engine/core-modules/linkedin-search/services/linkedin-search.service';
import { UnipileSearchAccountResolver } from 'src/engine/core-modules/linkedin-search/services/unipile-search-account.resolver';
import { type LinkedInSearchResponse } from 'src/engine/core-modules/linkedin-search/types/linkedin-search-response.type';
import { LinkedinSearchModeUnavailableError } from 'src/engine/core-modules/linkedin-search/utils/linkedin-search-mode.util';
import {
  SourcingQueryRefusedError,
  type SourcingSource,
  type SourcingSourcePage,
  type SourcingSourcePageRequest,
} from 'src/engine/core-modules/sourcing/sources/sourcing-source.type';
import { normalizeSourcePage } from 'src/engine/core-modules/sourcing/sources/utils/normalize-source-page.util';

// LinkedIn through the member's own Unipile seat: classic, Sales Navigator or
// Recruiter, whichever the seat has. Free; capped at 1,000 results a search.
@Injectable()
export class LinkedinSource implements SourcingSource {
  readonly key = 'linkedin';

  constructor(
    private readonly linkedInSearchService: LinkedInSearchService,
    private readonly unipileSearchAccountResolver: UnipileSearchAccountResolver,
  ) {}

  async fetchPage(
    request: SourcingSourcePageRequest,
  ): Promise<SourcingSourcePage> {
    const { entity, query, context } = request;
    const account = await this.unipileSearchAccountResolver.resolveForMember({
      workspaceId: context.workspaceId,
      workspaceMemberId: context.workspaceMemberId,
      userId: context.userId,
    });

    if (account === null) {
      throw new SourcingQueryRefusedError(
        'No LinkedIn account is connected for this member or workspace. Connect one, or use another source.',
      );
    }

    const { result, variant } = await this.search(request, account.accountId);
    const normalizerKey = isNonEmptyString(query.url)
      ? 'search_linkedin_from_url'
      : entity === 'company'
        ? 'search_linkedin_companies'
        : 'search_linkedin_people';

    return {
      normalized: normalizeSourcePage({
        normalizerKey,
        args: { searchType: variant, ...query },
        raw: result,
        entity,
        source: 'linkedin',
      }),
      providerTotal: result.paging?.total_count ?? null,
      ...(isNonEmptyString(result.cursor) && {
        nextPageToken: result.cursor,
      }),
      costUsd: 0,
      ...(variant !== undefined && { variant }),
    };
  }

  private async search(
    request: SourcingSourcePageRequest,
    accountId: string,
  ): Promise<{ result: LinkedInSearchResponse; variant?: string }> {
    const { entity, query, context, limit, pageToken } = request;

    // A cursor already carries the search, its mode included
    if (typeof pageToken === 'string' && pageToken !== '') {
      return {
        result: await this.linkedInSearchService.searchWithCursor(
          pageToken,
          accountId,
          { limit },
        ),
        variant: request.variant,
      };
    }

    if (isNonEmptyString(query.url)) {
      return {
        result: await this.linkedInSearchService.searchFromUrl(
          query.url,
          accountId,
          { limit },
        ),
      };
    }

    const searchParameters =
      query.filters ??
      (isNonEmptyString(query.keywords)
        ? { keywords: query.keywords }
        : undefined);

    if (searchParameters === undefined) {
      throw new SourcingQueryRefusedError(
        'A LinkedIn query needs keywords, filters (searchParameters) or a search URL.',
      );
    }

    const category = entity === 'company' ? 'companies' : 'people';
    let mode: LinkedInSearchType;

    try {
      ({ mode } = await this.linkedInSearchService.resolveSearchMode({
        workspaceId: context.workspaceId,
        accountId,
        category,
        requestedSearchType: request.variant,
      }));
    } catch (error) {
      if (error instanceof LinkedinSearchModeUnavailableError) {
        throw new SourcingQueryRefusedError(error.message);
      }

      throw error;
    }

    const search =
      entity === 'company'
        ? this.linkedInSearchService.searchCompaniesAuto.bind(
            this.linkedInSearchService,
          )
        : this.linkedInSearchService.searchPeopleAuto.bind(
            this.linkedInSearchService,
          );

    return {
      result: await search({ accountId, mode, searchParameters, limit }),
      variant: mode,
    };
  }
}
