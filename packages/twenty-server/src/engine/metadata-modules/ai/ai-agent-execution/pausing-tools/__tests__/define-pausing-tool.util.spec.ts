import { z } from 'zod';

import { type PausingToolDefinition } from 'src/engine/metadata-modules/ai/ai-agent-execution/pausing-tools/types/pausing-tool-definition.type';
import { definePausingTool } from 'src/engine/metadata-modules/ai/ai-agent-execution/pausing-tools/utils/define-pausing-tool.util';

const inputSchema = z.object({
  recordId: z.string(),
  amount: z.number(),
});

type TestInput = z.infer<typeof inputSchema>;

const outputSchema = z.object({ amount: z.number().min(1) });

const buildTool = (
  overrides: Partial<
    Omit<
      PausingToolDefinition<TestInput, z.infer<typeof outputSchema>>,
      'inputSchema' | 'outputSchema'
    >
  > = {},
) =>
  definePausingTool({
    inputSchema,
    outputSchema: () => outputSchema,
    complete: async ({ output }) => ({
      toolResult: { success: true, result: { amount: output.amount } },
      answerText: `Set ${output.amount}`,
    }),
    toSkippedToolResult: (input) => ({
      success: true,
      result: { skippedFor: input.recordId },
    }),
    ...overrides,
  });

const context = { executeTool: jest.fn() };

describe('definePausingTool', () => {
  it('refuses a call whose input does not match the schema', () => {
    const tool = buildTool();

    expect(tool.parseCall({ recordId: 1, amount: 'x' })).toBeNull();
  });

  it('rejects an output the tool schema does not accept', () => {
    const call = buildTool().parseCall({ recordId: 'r1', amount: 5 });

    const validation = call!.validate({ amount: 0 });

    expect(validation.isValid).toBe(false);
    expect(validation.isValid === false && validation.errorMessage).toContain(
      'expected number to be >=1',
    );
  });

  it('accepts an output the tool schema accepts', () => {
    const call = buildTool().parseCall({ recordId: 'r1', amount: 5 });

    expect(call!.validate({ amount: 5 })).toEqual({
      isValid: true,
      output: { amount: 5 },
    });
  });

  it('completes with the pending output the call was made with', async () => {
    const pendingToolOutput = { result: { status: 'pending', extra: 'kept' } };
    const complete = jest.fn(async () => ({
      toolResult: { success: true },
      answerText: 'done',
    }));
    const call = buildTool({ complete }).parseCall(
      { recordId: 'r1', amount: 5 },
      pendingToolOutput,
    );

    await call!.complete({ output: { amount: 5 }, context });

    expect(complete).toHaveBeenCalledWith({
      output: { amount: 5 },
      input: { recordId: 'r1', amount: 5 },
      pendingToolOutput,
      context,
    });
  });

  it('builds a skipped result from the call input', () => {
    const call = buildTool().parseCall({ recordId: 'r1', amount: 5 });

    expect(call!.toSkippedToolResult()).toEqual({
      success: true,
      result: { skippedFor: 'r1' },
    });
  });

  it('omits the running hooks when the tool defines none', () => {
    const call = buildTool().parseCall({ recordId: 'r1', amount: 5 });

    expect(call!.toRunningToolResult).toBeUndefined();
    expect(call!.toInterruptedToolResult).toBeUndefined();
  });

  it('exposes the running hook when the tool defines one', () => {
    const call = buildTool({
      toRunningToolResult: ({ input }) => ({
        success: true,
        result: { runningFor: input.recordId },
      }),
    }).parseCall({ recordId: 'r1', amount: 5 });

    expect(call!.toRunningToolResult!({ amount: 5 })).toEqual({
      success: true,
      result: { runningFor: 'r1' },
    });
  });
});
