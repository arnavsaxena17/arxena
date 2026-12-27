/* @license Enterprise */

// Files that still call an LLM provider directly instead of going through
// MeteredLlmService, so their usage is not billed. This list may only shrink:
// migrate a file, then delete its line. A guard test fails if a file outside
// this list makes a raw provider call, or if a listed file no longer does.
export const UNMETERED_LLM_CALL_SITES: readonly string[] = [
  'engine/core-modules/video-interview/transcribe.ts',
];
