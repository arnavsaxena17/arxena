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

describe('execute_tool credential guard', () => {
  it('refuses direct username/password for the LinkedIn connect tool', async () => {
    const resolveAndExecute = jest.fn();
    const tool = buildTool(resolveAndExecute);

    const output = await tool.execute({
      toolName: 'linkedin_unipile_connect_credentials',
      arguments: { username: 'me@example.com', password: 'hunter2' },
    });

    expect(output.success).toBe(false);
    expect(output.error).toContain('request_credential');
    expect(resolveAndExecute).not.toHaveBeenCalled();
  });

  it('lets a credentialId through', async () => {
    const resolveAndExecute = jest
      .fn()
      .mockResolvedValue({ success: true, message: 'ok' });
    const tool = buildTool(resolveAndExecute);

    await tool.execute({
      toolName: 'linkedin_unipile_connect_credentials',
      arguments: { credentialId: 'credential-1' },
    });

    expect(resolveAndExecute).toHaveBeenCalled();
  });
});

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

  it('surfaces code_interpreter top-level files and stdout', async () => {
    const tool = buildTool(jest.fn());
    const output = {
      success: true,
      message: 'Code executed successfully',
      stdout: 'done',
      files: [
        {
          fileId: 'file-1',
          filename: 'offer.pdf',
          mimeType: 'application/pdf',
        },
      ],
    };

    const modelOutput = await tool.toModelOutput!({
      output: output as never,
    });

    expect(modelOutput).toEqual({
      type: 'content',
      value: [
        { type: 'text', text: 'Code executed successfully' },
        { type: 'text', text: 'done' },
        {
          type: 'text',
          text: JSON.stringify({
            files: [
              {
                fileId: 'file-1',
                filename: 'offer.pdf',
                mimeType: 'application/pdf',
              },
            ],
          }),
        },
      ],
    });
  });

  it('keeps a partial lookup result and its field warning visible to the model', async () => {
    const tool = buildTool(jest.fn());
    const output = {
      success: true,
      message: 'Found 1 record',
      result: { id: 'record-1' },
      warnings: ["Field 'phone' not found on person. Did you mean: 'phones'?"],
    };

    const modelOutput = await tool.toModelOutput!({
      output,
    });

    expect(modelOutput).toEqual({
      type: 'content',
      value: [
        {
          type: 'text',
          text: "Found 1 record\nField 'phone' not found on person. Did you mean: 'phones'?",
        },
        { type: 'text', text: JSON.stringify({ id: 'record-1' }) },
      ],
    });
  });
});
