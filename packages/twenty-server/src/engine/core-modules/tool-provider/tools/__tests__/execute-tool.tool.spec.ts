import { createExecuteToolTool } from 'src/engine/core-modules/tool-provider/tools/execute-tool.tool';
import { type ToolRegistryService } from 'src/engine/core-modules/tool-provider/services/tool-registry.service';
import { type ToolContext } from 'src/engine/core-modules/tool-provider/types/tool-context.type';

const toolContext = { workspaceId: 'workspace-1' } as ToolContext;

const buildTool = (resolveAndExecute: jest.Mock) =>
  createExecuteToolTool(
    { resolveAndExecute } as unknown as ToolRegistryService,
    toolContext,
    {
      loadImage: async () => null,
    },
  );

describe('execute_tool toModelOutput', () => {
  it('serializes a raw array result instead of an empty text part', async () => {
    const fields = [
      {
        name: 'messagingChannel',
        type: 'SELECT',
        options: [{ value: 'WHATSAPP_OFFICIAL' }],
      },
    ];
    const tool = buildTool(jest.fn().mockResolvedValue(fields));

    const output = await tool.toModelOutput!({
      output: fields as never,
    });

    expect(output).toEqual({
      type: 'content',
      value: [{ type: 'text', text: JSON.stringify(fields) }],
    });
  });

  it('keeps the summary and result for a ToolOutput', async () => {
    const tool = buildTool(jest.fn());
    const output = {
      success: true,
      message: 'Found 1 record',
      result: { id: 'record-1' },
    };

    const modelOutput = await tool.toModelOutput!({
      output,
    });

    expect(modelOutput).toEqual({
      type: 'content',
      value: [
        { type: 'text', text: 'Found 1 record' },
        { type: 'text', text: JSON.stringify({ id: 'record-1' }) },
      ],
    });
  });
});
