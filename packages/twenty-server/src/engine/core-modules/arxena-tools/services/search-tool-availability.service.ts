import { Injectable } from '@nestjs/common';

import { type ToolProviderContext } from 'src/engine/core-modules/tool-provider/interfaces/tool-provider-context.type';
import { LinkedInSearchService } from 'src/engine/core-modules/linkedin-search/services/linkedin-search.service';
import { UnipileSearchAccountResolver } from 'src/engine/core-modules/linkedin-search/services/unipile-search-account.resolver';
import { getLinkedinSearchModeAvailability } from 'src/engine/core-modules/linkedin-search/utils/linkedin-search-mode.util';
import { HarvestLinkedinService } from 'src/engine/core-modules/org-chart/services/harvest-linkedin.service';
import {
  SOURCING_SEARCH_TOOLS,
  type SourcingSearchToolSpec,
} from 'src/engine/core-modules/sourcing/constants/sourcing-search-tools.const';

const LINKEDIN_TOOLS: readonly SourcingSearchToolSpec[] =
  SOURCING_SEARCH_TOOLS.filter((tool) => tool.sourceKey === 'linkedin');
const HARVEST_TOOLS: readonly SourcingSearchToolSpec[] =
  SOURCING_SEARCH_TOOLS.filter((tool) => tool.sourceKey === 'harvest');
const SEAT_TTL_MS = 60_000;

// The LinkedIn and Harvest search tools this member cannot use: no key, or
// a seat without that mode. Left out of the catalogue, so the agent never
// picks one that can only fail.
@Injectable()
export class SearchToolAvailabilityService {
  // The catalogue is built on every tool call, the seat rarely changes
  private readonly unavailableByMember = new Map<
    string,
    { names: string[]; readAt: number }
  >();

  constructor(
    private readonly linkedInSearchService: LinkedInSearchService,
    private readonly unipileSearchAccountResolver: UnipileSearchAccountResolver,
    private readonly harvestLinkedinService: HarvestLinkedinService,
  ) {}

  async listUnavailable(
    context: Pick<
      ToolProviderContext,
      'workspaceId' | 'userId' | 'actorContext'
    >,
  ): Promise<ReadonlySet<string>> {
    return new Set([
      ...(this.harvestLinkedinService.isConfigured()
        ? []
        : HARVEST_TOOLS.map((tool) => tool.name)),
      ...(await this.unavailableLinkedinTools(context)),
    ]);
  }

  private async unavailableLinkedinTools({
    workspaceId,
    userId,
    actorContext,
  }: Pick<
    ToolProviderContext,
    'workspaceId' | 'userId' | 'actorContext'
  >): Promise<string[]> {
    const workspaceMemberId = actorContext?.workspaceMemberId ?? undefined;
    const key = `${workspaceId}:${workspaceMemberId ?? ''}:${userId ?? ''}`;
    const cached = this.unavailableByMember.get(key);

    if (cached !== undefined && Date.now() - cached.readAt < SEAT_TTL_MS) {
      return cached.names;
    }

    let names: string[] = [];

    try {
      const account = await this.unipileSearchAccountResolver.resolveForMember({
        workspaceId,
        workspaceMemberId,
        userId,
      });

      // With no account of their own the member can still name one
      // (account_id); without either, the search says what is missing
      if (account !== null) {
        const profile =
          await this.linkedInSearchService.findStoredLinkedinProfile(
            workspaceId,
            account.accountId,
          );

        names = LINKEDIN_TOOLS.filter(
          (tool) =>
            !getLinkedinSearchModeAvailability(
              profile,
              tool.entity === 'company' ? 'companies' : 'people',
            ).available.some((mode) => mode === tool.variant),
        ).map((tool) => tool.name);
      }
    } catch {
      // Unknown seat: list every mode, the search itself says what is missing
    }

    this.unavailableByMember.set(key, { names, readAt: Date.now() });

    return names;
  }
}
