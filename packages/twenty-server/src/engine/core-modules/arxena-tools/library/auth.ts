import { isLibrarySearchToolName } from './schemas';

const MCP_RESULT_MAX_CHARS = 100_000;

// The server routes these results into lists and never shows rows to the
// model, so a full 100-row page (company summaries are long) must reach it
// intact; a truncated page cannot be parsed into list rows.
const LIST_ROUTED_RESULT_MAX_CHARS = 500_000;

export const truncateToolResult = (
  value: unknown,
  toolName?: string,
): unknown => {
  const maxChars =
    toolName !== undefined && isLibrarySearchToolName(toolName)
      ? LIST_ROUTED_RESULT_MAX_CHARS
      : MCP_RESULT_MAX_CHARS;
  const serialized = JSON.stringify(value);
  if (serialized.length <= maxChars) {
    return value;
  }

  return {
    truncated: true,
    message: `Result exceeded ${maxChars} characters and was truncated.`,
    preview: serialized.slice(0, maxChars),
  };
};
