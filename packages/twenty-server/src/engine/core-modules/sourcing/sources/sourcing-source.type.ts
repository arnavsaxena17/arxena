import { type OutreachEntity } from 'src/engine/core-modules/outreach-command/rows/outreach-rows.types';
import { type NormalizedToolOutput } from 'src/engine/core-modules/outreach-command/rows/utils/outreach-rows-normalizers.util';
import { type ResdexSearch } from 'src/engine/core-modules/sourcing/sources/utils/resdex-search.util';

// What the agent asks one database for. The agent writes the query in the
// database's own terms: keywords for a boolean keyword search, filters for a
// faceted one, a URL for a saved search.
export type SourcingSourceQuery = {
  keywords?: string;
  filters?: Record<string, unknown>;
  url?: string;
  text?: string;
  // naukri hiring: the applies folder, apply_inbox (default) or others
  folder?: string;
  // naukri resdex: the search form to fill and run before reading; absent,
  // the search open in the browser is read
  resdex?: ResdexSearch;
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
  // A free list the recruiter owns (a job's applicants): read every page,
  // whatever the judge says or the target, so every applicant is on the tab
  readAll?: boolean;
};

// One database. Sources only fetch and normalise; dedupe, judging, the tab
// and the ledger are SourcingService's.
export type SourcingSource = {
  // The SOURCING_SOURCES key, so the brief's source pick and the budget apply
  key: string;
  // The query is whatever search is open in the recruiter's browser, so the
  // request alone does not identify it and cannot be matched to an earlier run
  readsOpenPage?: boolean;
  fetchPage(request: SourcingSourcePageRequest): Promise<SourcingSourcePage>;
};

// A query the source will not run as written: no seat for the variant, no
// usable filter, no connected account. The message says how to fix it.
export class SourcingQueryRefusedError extends Error {}
