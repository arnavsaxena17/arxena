import { type PausingToolCall } from 'src/engine/metadata-modules/ai/ai-agent-execution/pausing-tools/types/pausing-tool-call.type';

// Type-erased so tools with different inputs can share one map
export type PausingTool = {
  // The pending output carries what the server resolved when the call was made
  parseCall: (
    toolInput: unknown,
    pendingToolOutput?: unknown,
  ) => PausingToolCall | null;
};
