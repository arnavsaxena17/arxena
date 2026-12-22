import {
  BRIGHT_DATA_COST_PER_RECORD_USD,
  BRIGHT_DATA_SERP_COST_PER_REQUEST_USD,
} from 'src/engine/core-modules/bright-data/ludicrous/constants/bright-data-ludicrous-pricing.const';
import { HARVEST_COST_PER_RECORD_USD } from 'src/engine/core-modules/org-chart/utils/harvest-search-params.util';

// Sources that bill per call or per record and must ask the run budget first
export const SOURCING_PAID_SOURCE_KEYS: ReadonlySet<string> = new Set([
  'bright-data',
  'harvest',
  'apollo',
  'serp',
]);

// What one returned record costs, for the estimate the budget check needs.
// A source missing here is treated as free.
export const SOURCING_COST_PER_RECORD_USD: Readonly<Record<string, number>> = {
  'bright-data': BRIGHT_DATA_COST_PER_RECORD_USD,
  harvest: HARVEST_COST_PER_RECORD_USD,
  // SERP bills per request of 10 results
  serp: BRIGHT_DATA_SERP_COST_PER_REQUEST_USD / 10,
};

// The most rows one query can return, past which it has to be sliced
export const SOURCING_MAX_ROWS_PER_QUERY: Readonly<Record<string, number>> = {
  linkedin: 1000,
  harvest: 1000,
  'bright-data': 1100,
  serp: 100,
  // Free to read, but every new person is judged
  naukri: 2000,
};
