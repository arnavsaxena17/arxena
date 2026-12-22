import { type OutreachPersonRow } from '@/outreach-home/types/outreach-home.types';

export const OUTREACH_CACHE_UPDATED_EVENT = 'outreach-cache-updated';

export type OutreachCacheKind =
  | 'people'
  | 'companies'
  | 'journey'
  | 'aiColumn'
  | 'tableView';

export type OutreachTableTab = 'people' | 'companies';

export type OutreachAiColumnRunProgress = {
  runId: string;
  label: string;
  // A judge run reuses the column run; the bar names it differently
  kind?: 'column' | 'judge';
  // Which table the column belongs to, so only that tab shows the progress.
  tab: OutreachTableTab;
  status: 'queued' | 'running' | 'completed' | 'failed' | 'cancelled';
  total: number;
  done: number;
  failed: number;
  error?: string;
};

export type OutreachTableFilter =
  | { columnId: string; kind: 'values'; values: string[] }
  | {
      columnId: string;
      kind: 'condition';
      operator:
        | 'contains'
        | 'notContains'
        | 'equals'
        | 'empty'
        | 'notEmpty'
        | 'greaterThan'
        | 'greaterThanOrEqual'
        | 'lessThan'
        | 'lessThanOrEqual';
      value: string;
    };

export type OutreachTableSort = {
  columnId: string;
  direction: 'asc' | 'desc';
};

// The filters and sort the agent applied to a table, shared with everyone
// looking at the project.
export type OutreachTableView = {
  tab: OutreachTableTab;
  filters: OutreachTableFilter[];
  sort: OutreachTableSort | null;
  summary: string;
  updatedAt: string;
};

export type OutreachCacheUpdatedPayload = {
  projectId: string;
  kind: OutreachCacheKind;
  aiColumnRun?: OutreachAiColumnRunProgress;
  tableView?: OutreachTableView;
  // The rows the write touched, when it could name them. Absent means the
  // client must refetch: rows may have been removed, not only added
  rows?: OutreachPersonRow[];
};

export const outreachProjectCacheRoom = (projectId: string): string =>
  `outreach-project-${projectId}`;
