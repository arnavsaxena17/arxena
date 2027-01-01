import {
  type OutreachEntity,
  type OutreachRow,
} from 'src/engine/core-modules/outreach-command/rows/outreach-rows.types';
import { type NormalizedToolOutput } from 'src/engine/core-modules/outreach-command/rows/utils/outreach-rows-normalizers.util';
import { type SourcingSpec } from 'src/engine/core-modules/outreach-command/utils/sourcing-spec.util';
import { type ResdexSearch } from 'src/engine/core-modules/sourcing/sources/utils/resdex-search.util';

// A query as it is saved in the ledger's cursor. Queries saved before each
// database had its own tool use the same keys, so they still resume.
export type SourcingQuery = {
  // Google: the search string. Older LinkedIn and Harvest queries too.
  keywords?: string;
  // LinkedIn, Harvest and Bright Data: the database's own filters
  filters?: Record<string, unknown>;
  // A pasted search, or the Naukri tab to read
  url?: string;
  text?: string;
  // LinkedIn: the account the recruiter named; absent, the member's own
  accountId?: string;
  // Naukri applicants: the applies folder, apply_inbox (default) or others
  folder?: string;
  // Naukri: the stored login whose browser is read; absent, the chat's account
  naukriAccountId?: string;
  // The Resdex form to fill and run before reading; absent, the search open
  // in the browser is read
  resdex?: ResdexSearch;
};

export type SourcingPageRequest = {
  entity: OutreachEntity;
  variant?: string;
  query: SourcingQuery;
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

export type SourcingPage = {
  normalized: NormalizedToolOutput;
  // What the provider says the query matches, when it says
  providerTotal: number | null;
  // Absent when there is no next page
  nextPageToken?: string | number;
  costUsd: number;
  // The variant that actually ran
  variant?: string;
  // Query parameters the provider ignored, for the agent to fix
  ignoredParameters?: string[];
  // What names in the query were matched to ("Pune" -> "Pune, Maharashtra,
  // India"), so a wrong match is visible
  resolvedNames?: string[];
  // How much the rows show: a full profile (a Naukri Hiring Excel row) is
  // judged at the profile stage, where unknown fails. Default snapshot.
  stage?: 'snapshot' | 'profile';
  // A free list the recruiter owns (a job's applicants): read every page,
  // whatever the judge says or the target, so every applicant is on the tab
  readAll?: boolean;
};

// How a search tool reads one page of its database. It only fetches and
// normalises; paging, dedupe, judging, the tab and the ledger are
// SourcingService's.
export type SourcingPageReader = {
  // The SOURCING_SOURCES key, so the brief's source pick and the budget apply
  sourceKey: string;
  entity?: OutreachEntity;
  variant?: string;
  // The query is whatever search is open in the recruiter's browser, so the
  // request alone does not identify it and cannot be matched to an earlier run
  readsOpenPage?: boolean;
  // Why a new query cannot run as written; asked before anything is fetched
  refuseQuery?: (query: SourcingQuery, spec: SourcingSpec) => string | null;
  // A dropped connection is retried only where reading again costs nothing
  retryDroppedConnection?: boolean;
  // What the search was, for the ledger; the default names its keywords
  describeQuery?: (query: SourcingQuery) => string | undefined;
  fetchPage(request: SourcingPageRequest): Promise<SourcingPage>;
};

// A query the source will not run as written: no usable filter, no connected
// account, a name it does not know. The message says how to fix it.
export class SourcingQueryRefusedError extends Error {}

// A search that was only looked at: what it matched, with nothing saved,
// judged or recorded
export class SourcingLookOnlyResult extends Error {
  constructor(
    message: string,
    readonly result: Record<string, unknown>,
    // The people on the page read, for code; absent when it could not be read
    readonly rows?: OutreachRow[],
  ) {
    super(message);
  }
}
