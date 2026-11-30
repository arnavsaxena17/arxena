import { type ToolIndexEntry } from 'src/engine/core-modules/tool-provider/types/tool-index-entry.type';
import { type ToolExecutionContext } from 'src/engine/core-modules/tool/types/tool-execution-context.type';
import { type ToolModelContent } from 'src/engine/core-modules/tool/types/tool.type';
import { type ToolOutput } from 'src/engine/core-modules/tool/types/tool-output.type';

export type ToolDescriptor = ToolIndexEntry & {
  inputSchema: object;
  // Present when the tool returns media the model must see (a screenshot).
  // Kept off ToolIndexEntry so the serialized catalog stays plain JSON.
  toModelOutput?: (
    output: ToolOutput,
    context: ToolExecutionContext,
  ) => Promise<ToolModelContent[]> | ToolModelContent[];
};
