import { Injectable, Logger } from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';

import {
  type RestRequest,
  type RestTransport,
} from 'src/engine/core-modules/arxena-tools/library/api/rest-client';
import {
  LinkedinNamedSearchService,
  LinkedinUnknownNameError,
} from 'src/engine/core-modules/linkedin-search/services/linkedin-named-search.service';
import { LinkedInSearchService } from 'src/engine/core-modules/linkedin-search/services/linkedin-search.service';
import { UnipileSearchAccountResolver } from 'src/engine/core-modules/linkedin-search/services/unipile-search-account.resolver';
import {
  LinkedinSearchModeUnavailableError,
  type LinkedinSearchCategory,
} from 'src/engine/core-modules/linkedin-search/utils/linkedin-search-mode.util';
import {
  HarvestLinkedinService,
  HarvestSearchRefusedError,
} from 'src/engine/core-modules/org-chart/services/harvest-linkedin.service';
import { type HarvestSearchKind } from 'src/engine/core-modules/org-chart/utils/harvest-search-params.util';
import { OutreachTabTool } from 'src/engine/core-modules/tool/tools/outreach-tab-tool/outreach-tab-tool';
import { type ToolExecutionContext } from 'src/engine/core-modules/tool/types/tool-execution-context.type';

export type ArxenaRestRequest = RestRequest;
export type ArxenaRestTransport = RestTransport;

type InProcessRoute = (
  request: ArxenaRestRequest,
  context: ToolExecutionContext,
) => Promise<unknown>;

// Refusals keep the words an HTTP answer would have, so a handler's caller
// reads both the same way
const refused = (request: ArxenaRestRequest, message: string): Error =>
  new Error(
    `REST API call to /${request.pathPrefix}/${request.endpoint} failed: 400 ${message}`,
  );

const limitOf = (request: ArxenaRestRequest): number | undefined =>
  request.queryParams?.limit === undefined
    ? undefined
    : Number(request.queryParams.limit);

// Library handlers used to call this server's own REST API. A route listed
// here is answered by calling the Nest tool directly, the same code the REST
// controller calls, so it skips the HTTP hop, the token and the guards. Routes
// not listed still go over HTTP; move them across one at a time.
// Set ARXENA_IN_PROCESS_TOOLS=false to send everything back over HTTP.
@Injectable()
export class ArxenaInProcessRestTransportService {
  private readonly logger = new Logger(
    ArxenaInProcessRestTransportService.name,
  );

  constructor(private readonly moduleRef: ModuleRef) {}

  private readonly routes: Record<string, InProcessRoute> = {
    'POST linkedin-search/search/auto/people': (request, context) =>
      this.searchLinkedin(request, context, 'people'),
    'POST linkedin-search/search/auto/companies': (request, context) =>
      this.searchLinkedin(request, context, 'companies'),
    'POST linkedin-search/search/url': async (request, context) =>
      this.moduleRef
        .get(LinkedInSearchService, { strict: false })
        .searchFromUrl(
          String(request.body?.url),
          await this.linkedinAccountId(request, context),
          { limit: limitOf(request) },
        ),
    'POST linkedin-search/search/continue': async (request, context) =>
      this.moduleRef
        .get(LinkedInSearchService, { strict: false })
        .searchWithCursor(
          String(request.body?.cursor),
          await this.linkedinAccountId(request, context),
          { limit: limitOf(request) },
        ),
    'POST harvest-search/leads': (request) =>
      this.searchHarvest(request, 'leads'),
    'POST harvest-search/accounts': (request) =>
      this.searchHarvest(request, 'accounts'),
    'POST export-or-dedupe-project-tab/run': (request, context) =>
      this.moduleRef
        .get(OutreachTabTool, { strict: false })
        .execute({ ...request.body }, context),
  };

  isEnabled(): boolean {
    return (
      process.env.ARXENA_IN_PROCESS_TOOLS?.trim().toLowerCase() !== 'false'
    );
  }

  getRouteKeys(): string[] {
    return Object.keys(this.routes);
  }

  forContext(context: ToolExecutionContext): ArxenaRestTransport | undefined {
    if (!this.isEnabled()) {
      return undefined;
    }

    return async (request) => {
      const route =
        this.routes[
          `${request.method} ${request.pathPrefix}/${request.endpoint}`
        ];

      if (route === undefined) {
        return { handled: false };
      }

      this.logger.debug(
        `${request.method} /${request.pathPrefix}/${request.endpoint} answered in process`,
      );

      return { handled: true, data: await route(request, context) };
    };
  }

  private async linkedinAccountId(
    request: ArxenaRestRequest,
    context: ToolExecutionContext,
  ): Promise<string> {
    // The account the recruiter named, as the REST endpoint takes it
    const named = request.queryParams?.account_id?.trim();

    if (named) {
      return named;
    }

    const account = await this.moduleRef
      .get(UnipileSearchAccountResolver, { strict: false })
      .resolveForMember({
        workspaceId: context.workspaceId,
        workspaceMemberId: context.workspaceMemberId,
        userId: context.userId,
      });

    if (account === null) {
      throw refused(
        request,
        'No LinkedIn account is connected for this member or workspace. Connect one, or use another source.',
      );
    }

    return account.accountId;
  }

  private async searchLinkedin(
    request: ArxenaRestRequest,
    context: ToolExecutionContext,
    category: LinkedinSearchCategory,
  ): Promise<unknown> {
    const accountId = await this.linkedinAccountId(request, context);

    try {
      const { mode } = await this.moduleRef
        .get(LinkedInSearchService, { strict: false })
        .resolveSearchMode({
          workspaceId: context.workspaceId,
          accountId,
          category,
          requestedSearchType: request.body?.searchType,
        });

      return await this.moduleRef
        .get(LinkedinNamedSearchService, { strict: false })
        .search({
          accountId,
          mode,
          category,
          searchParameters: request.body?.searchParameters as
            | Record<string, unknown>
            | undefined,
          limit: limitOf(request),
        });
    } catch (error) {
      if (
        error instanceof LinkedinUnknownNameError ||
        error instanceof LinkedinSearchModeUnavailableError
      ) {
        throw refused(request, error.message);
      }

      throw error;
    }
  }

  private async searchHarvest(
    request: ArxenaRestRequest,
    kind: HarvestSearchKind,
  ): Promise<unknown> {
    const harvest = this.moduleRef.get(HarvestLinkedinService, {
      strict: false,
    });

    if (!harvest.isConfigured()) {
      throw refused(
        request,
        'Harvest is not configured (HARVEST_API_KEY). Use another source.',
      );
    }

    try {
      return await harvest.searchSalesNavigator({
        kind,
        searchParameters: request.body?.searchParameters as
          | Record<string, unknown>
          | undefined,
        page: request.body?.page as number | undefined,
        limit: request.body?.limit as number | undefined,
      });
    } catch (error) {
      if (error instanceof HarvestSearchRefusedError) {
        throw refused(request, error.message);
      }

      throw error;
    }
  }
}
