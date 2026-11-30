import { type FlexibleSchema } from '@ai-sdk/provider-utils';
import { type PermissionFlagType } from 'twenty-shared/constants';

import { type ToolExecutionContext } from 'src/engine/core-modules/tool/types/tool-execution-context.type';
import { type ToolInput } from 'src/engine/core-modules/tool/types/tool-input.type';
import { type ToolOutput } from 'src/engine/core-modules/tool/types/tool-output.type';

// A tool that produces media (a screenshot, a chart) returns it here so the
// model receives the bytes, not just a file URL it cannot open.
export type ToolModelContent =
  | { type: 'text'; text: string }
  | { type: 'image'; data: string; mediaType: string };

export type Tool = {
  description: string;
  inputSchema: FlexibleSchema<unknown>;
  execute(input: ToolInput, context: ToolExecutionContext): Promise<ToolOutput>;
  // Optional: convert the tool output into model-visible content. Without it
  // the output is sent as JSON, which drops any media.
  toModelOutput?(options: {
    output: ToolOutput;
    context: ToolExecutionContext;
  }): Promise<ToolModelContent[]> | ToolModelContent[];
  flag?: PermissionFlagType;
};
