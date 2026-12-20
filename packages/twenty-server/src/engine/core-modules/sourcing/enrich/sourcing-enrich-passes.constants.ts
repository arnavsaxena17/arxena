export const SOURCING_ENRICH_PASSES_JOB_NAME = 'SourcingEnrichPassesJob';

export type SourcingEnrichPassesJobData = {
  workspaceId: string;
  projectId: string;
  // People-tab row keys of rows the judge passed
  rowKeys: string[];
  threadId?: string;
  workspaceMemberId?: string;
  userId?: string;
  attempt?: number;
};

// The paging script and the extension opening pass profiles share one
// sandbox browser: each holds its key while it drives it
export const naukriSandboxEnrichingKey = (sessionId: string): string =>
  `naukri-sandbox-enriching:${sessionId}`;
export const naukriSandboxPagingKey = (sessionId: string): string =>
  `naukri-sandbox-paging:${sessionId}`;
