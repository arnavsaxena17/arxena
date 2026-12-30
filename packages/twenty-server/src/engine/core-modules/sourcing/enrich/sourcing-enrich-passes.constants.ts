export const SOURCING_ENRICH_PASSES_JOB_NAME = 'SourcingEnrichPassesJob';

export type SourcingEnrichPassesJobData = {
  workspaceId: string;
  projectId: string;
  // People-tab row keys of rows the judge passed
  rowKeys: string[];
  // Only an explicit open_passed_profiles call opens Naukri tabs for the agent.
  openNaukri?: boolean;
  // Resdex passes already saved that a new search found again: their preview
  // link is new, and the one opened before has expired
  refreshKeys?: string[];
  // Reopen refreshKeys only, at most this many, outside the credit cap: the
  // recruiter already paid for these profiles. Opens nobody else.
  paidLimit?: number;
  threadId?: string;
  workspaceMemberId?: string;
  userId?: string;
  attempt?: number;
};

// The paging script and the agent's profile opens share one
// sandbox browser: each holds its key while it drives it
export const naukriSandboxEnrichingKey = (sessionId: string): string =>
  `naukri-sandbox-enriching:${sessionId}`;
export const naukriSandboxPagingKey = (sessionId: string): string =>
  `naukri-sandbox-paging:${sessionId}`;
