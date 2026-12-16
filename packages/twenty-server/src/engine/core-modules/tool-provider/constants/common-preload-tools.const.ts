import { SEARCH_EXA_APP_TOOL_NAME } from 'src/engine/core-modules/arxena-tools/utils/search-tools-config';

// Tools whose schemas are always in the model's tool list. One list for Ask AI
// and the workspace MCP endpoint; unknown names are skipped when loading.
export const COMMON_PRELOAD_TOOLS: string[] = [
  // 'search_help_center',
  SEARCH_EXA_APP_TOOL_NAME,
  // The computer tool is the only way to drive a browser, and a model that has
  // to discover it first tends to conclude it does not exist. Preloading the
  // schema keeps it in view; it is skipped when COMPUTER_ENABLED is false.
  'computer',
  // The model must reach for the secure link instead of asking for a password
  // in chat, so the vault tools stay in view from the first turn.
  'request_credential',
  'list_credentials',
  // Naukri employer login needs the rotating MFA QR scan page; a model that
  // has to discover these first tends to screenshot the QR instead.
  'start_naukri_mfa_login',
  'check_naukri_mfa_login',
];

// Drops tools the server has switched off, so the prompt never lists a tool
// that was not loaded
export const getPreloadToolNames = (
  excludedToolNames: ReadonlySet<string>,
): string[] =>
  COMMON_PRELOAD_TOOLS.filter((toolName) => !excludedToolNames.has(toolName));
