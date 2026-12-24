// When a search page stops being worth paging, for every source. These were
// the Bright Data executor's stop rules; they now decide every search tool's
// advice too, so every source stops on the same evidence.

// A page judged below this share of passes is not worth the next page as is
export const SOURCING_MIN_PAGE_PRECISION = 0.6;

// A page whose rows are mostly already on the tab has run dry
export const SOURCING_MIN_NEW_ROW_SHARE = 0.2;

// Small pages are too noisy to stop on
export const SOURCING_MIN_JUDGED_ROWS_TO_STOP = 5;

// Below this the query itself is wrong: refine it rather than page on
export const SOURCING_REFINE_PRECISION = 0.3;

// Undecided people keep a search reading, since a full profile may pass them.
// This many pages in a row without one pass means the query is too loose.
export const SOURCING_MAX_PAGES_WITHOUT_PASS = 3;
