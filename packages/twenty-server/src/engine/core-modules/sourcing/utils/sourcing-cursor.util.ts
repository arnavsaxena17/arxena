import { type OutreachEntity } from 'src/engine/core-modules/outreach-command/rows/outreach-rows.types';
import { type SourcingSourceQuery } from 'src/engine/core-modules/sourcing/sources/sourcing-source.type';

// Everything needed to fetch the next page, so the agent passes one opaque
// string instead of offsets, page numbers or provider cursors
export type SourcingCursorState = {
  source: string;
  entity: OutreachEntity;
  variant?: string;
  query: SourcingSourceQuery;
  pageToken: string | number;
  // Rows this query has fetched over earlier calls, for fetchableRemaining
  fetchedSoFar?: number;
  // The query's id on the ledger, kept across calls so its totals add up
  queryId?: string;
};

export const encodeSourcingCursor = (state: SourcingCursorState): string =>
  Buffer.from(JSON.stringify(state), 'utf8').toString('base64url');

// Undefined for anything that is not a cursor this service wrote
export const decodeSourcingCursor = (
  cursor: string,
): SourcingCursorState | undefined => {
  try {
    const state = JSON.parse(
      Buffer.from(cursor, 'base64url').toString('utf8'),
    ) as Partial<SourcingCursorState>;

    if (
      typeof state.source !== 'string' ||
      (state.entity !== 'people' && state.entity !== 'company') ||
      typeof state.query !== 'object' ||
      state.query === null ||
      (typeof state.pageToken !== 'string' &&
        typeof state.pageToken !== 'number')
    ) {
      return undefined;
    }

    return state as SourcingCursorState;
  } catch {
    return undefined;
  }
};
