import { ComputerTool } from 'src/engine/core-modules/tool/tools/computer-tool/computer-tool';
import { type ToolExecutionContext } from 'src/engine/core-modules/tool/types/tool-execution-context.type';

const context = {
  workspaceId: 'workspace-1',
  threadId: 'thread-1',
} as ToolExecutionContext;

const exportDownload = (writeFile: jest.Mock) =>
  new ComputerTool(
    {
      execute: jest.fn().mockResolvedValue({
        summary: 'Ran command (exit 0)',
        files: [
          {
            filename: 'Naukri_JaneDoe[28y_0m] (1).doc',
            content: Buffer.from('cv'),
            mimeType: 'application/msword',
          },
        ],
      }),
    } as never,
    { writeFile } as never,
    { signFileByIdUrl: jest.fn().mockResolvedValue('https://signed') } as never,
    {} as never,
    {
      findWorkspaceTwentyStandardAndCustomApplicationOrThrow: jest
        .fn()
        .mockResolvedValue({
          workspaceCustomFlatApplication: { universalIdentifier: 'app-1' },
        }),
    } as never,
    {} as never,
    { resolve: jest.fn().mockResolvedValue({ outcome: 'NONE' }) } as never,
  ).execute({ action: 'exec', command: 'ls' }, context);

describe('ComputerTool file uploads', () => {
  it('should store a download whose name has brackets and spaces', async () => {
    const writeFile = jest.fn().mockResolvedValue({ id: 'file-1' });
    const output = await exportDownload(writeFile);

    expect(writeFile.mock.calls[0][0].resourcePath).toMatch(
      /^[\w./-]+-Naukri_JaneDoe_28y_0m___1_\.doc$/,
    );
    expect(output.success).toBe(true);
    expect(output.result?.files).toHaveLength(1);
  });

  it('should report an error when a file could not be saved', async () => {
    const output = await exportDownload(
      jest.fn().mockRejectedValue(new Error('storage down')),
    );

    expect(output.success).toBe(false);
    expect(output.error).toContain('1 of 1 file(s) could not be saved');
  });
});
