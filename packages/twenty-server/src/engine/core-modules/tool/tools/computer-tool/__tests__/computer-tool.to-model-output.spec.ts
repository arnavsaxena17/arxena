import { type ToolExecutionContext } from 'src/engine/core-modules/tool/types/tool-execution-context.type';
import { type ToolOutput } from 'src/engine/core-modules/tool/types/tool-output.type';
import { ComputerTool } from 'src/engine/core-modules/tool/tools/computer-tool/computer-tool';

const buildTool = (
  fileContent: { buffer: Buffer; mimeType: string } | null,
) => {
  const computerService = { execute: jest.fn() };
  const fileStorageService = { writeFile: jest.fn() };
  const fileUrlService = { signFileByIdUrl: jest.fn() };
  const fileService = {
    getFileContentById: jest.fn().mockResolvedValue(fileContent),
  };
  const applicationService = {
    findWorkspaceTwentyStandardAndCustomApplicationOrThrow: jest.fn(),
  };
  const credentialVaultService = {
    resolvePayload: jest.fn(),
    markUsed: jest.fn(),
  };

  const tool = new ComputerTool(
    computerService as never,
    fileStorageService as never,
    fileUrlService as never,
    fileService as never,
    applicationService as never,
    credentialVaultService as never,
    {} as never,
  );

  return { tool, fileService };
};

const context = {
  workspaceId: 'workspace-1',
  threadId: 'thread-1',
} as ToolExecutionContext;

describe('ComputerTool.toModelOutput', () => {
  it('returns the screenshot bytes as an image part so the model can see it', async () => {
    const pngBytes = Buffer.from('fake-png-bytes');
    const { tool } = buildTool({ buffer: pngBytes, mimeType: 'image/png' });

    const output: ToolOutput = {
      success: true,
      message: 'Took a screenshot',
      result: {
        action: 'screenshot',
        summary: 'Took a screenshot',
        text: 'Example Domain',
        windowTitle: 'Example Domain',
        files: [
          {
            fileId: 'file-1',
            filename: 'screen.png',
            url: 'https://signed/screen.png',
            mimeType: 'image/png',
          },
        ],
      },
    };

    const content = await tool.toModelOutput({ output, context });

    expect(content).toEqual(
      expect.arrayContaining([
        {
          type: 'text',
          text: '[screenshot screen.png fileId=file-1]',
        },
        {
          type: 'image',
          data: pngBytes.toString('base64'),
          mediaType: 'image/png',
        },
      ]),
    );
  });

  it('keeps the summary and page text as text parts', async () => {
    const { tool } = buildTool(null);

    const output: ToolOutput = {
      success: true,
      message: 'Opened the page',
      result: {
        action: 'open',
        summary: 'Opened https://example.com',
        text: 'Example Domain body',
        windowTitle: 'Example Domain',
        files: [],
      },
    };

    const content = await tool.toModelOutput({ output, context });

    expect(content).toEqual([
      {
        type: 'text',
        text: 'Opened https://example.com\nwindow: Example Domain',
      },
      { type: 'text', text: 'Example Domain body' },
    ]);
  });

  it('degrades to a text note when the screenshot cannot be loaded', async () => {
    const { tool } = buildTool(null);

    const output: ToolOutput = {
      success: true,
      message: 'Took a screenshot',
      result: {
        action: 'screenshot',
        summary: 'Took a screenshot',
        files: [
          {
            fileId: 'file-1',
            filename: 'screen.png',
            url: 'https://signed/screen.png',
            mimeType: 'image/png',
          },
        ],
      },
    };

    const content = await tool.toModelOutput({ output, context });

    expect(content).toEqual(
      expect.arrayContaining([
        {
          type: 'text',
          text: '[screenshot screen.png could not be loaded]',
        },
      ]),
    );
  });

  it('reports a non-image file as text instead of an image part', async () => {
    const { tool } = buildTool(null);

    const output: ToolOutput = {
      success: true,
      message: 'Downloaded a file',
      result: {
        action: 'exec',
        summary: 'Ran command',
        files: [
          {
            fileId: 'file-2',
            filename: 'report.pdf',
            url: 'https://signed/report.pdf',
            mimeType: 'application/pdf',
          },
        ],
      },
    };

    const content = await tool.toModelOutput({ output, context });

    expect(content).toEqual(
      expect.arrayContaining([
        {
          type: 'text',
          text: '[file: report.pdf (application/pdf) fileId=file-2]',
        },
      ]),
    );
  });
});
