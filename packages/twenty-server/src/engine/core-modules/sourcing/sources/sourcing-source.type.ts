import { type OutreachEntity } from 'src/engine/core-modules/outreach-command/rows/outreach-rows.types';
import { type NormalizedToolOutput } from 'src/engine/core-modules/outreach-command/rows/utils/outreach-rows-normalizers.util';

// What the agent asks one database for. The agent writes the query in the
// database's own terms: keywords for a boolean keyword search, filters for a
// faceted one, a URL for a saved search.
export type SourcingSourceQuery = {
  keywords?: string;
  filters?: Record<string, unknown>;
  url?: string;
  text?: string;
};

export type SourcingSourcePageRequest = {
  entity: OutreachEntity;
  variant?: string;
  query: SourcingSourceQuery;
  // The provider's own token for the next page, from the previous page
  pageToken?: string | number;
  limit: number;
  context: {
    workspaceId: string;
    workspaceMemberId?: string;
    userId?: string;
    projectId: string;
    // The chat, so a browser-driven source finds the thread's sandbox
    threadId?: string;
  };
};

export type SourcingSourcePage = {
  normalized: NormalizedToolOutput;
  // What the provider says the query matches, when it says
  providerTotal: number | null;
  // Absent when there is no next page
  nextPageToken?: string | number;
  costUsd: number;
  // The variant that actually ran (a LinkedIn seat may pick it)
  variant?: string;
  // Query parameters the provider ignored, for the agent to fix
  ignoredParameters?: string[];
  // How much the rows show: a full profile (a Naukri Hiring Excel row) is
  // judged at the profile stage, where unknown fails. Default snapshot.
  stage?: 'snapshot' | 'profile';
};

// One database. Sources only fetch and normalise; dedupe, judging, the tab
// and the ledger are SourcingService's.
export type SourcingSource = {
  // The SOURCING_SOURCES key, so the brief's source pick and the budget apply
  key: string;
  fetchPage(request: SourcingSourcePageRequest): Promise<SourcingSourcePage>;
};

// A query the source will not run as written: no seat for the variant, no
// usable filter, no connected account. The message says how to fix it.
export class SourcingQueryRefusedError extends Error {}
