import { CandidateSourcingController } from 'src/engine/core-modules/candidate-sourcing/controllers/candidate-sourcing.controller';

// "Attach this JD to the project" has to land the same way the web upload
// does: an attachment row on the project, plus the parsed fields written back.
describe('CandidateSourcingController.attachFileToProject', () => {
  const projectId = 'project-1';
  const fileId = 'file-1';

  const buildController = ({
    fileContent = { buffer: Buffer.from('pdf'), mimeType: 'application/pdf' },
    uploadFails = false,
    jobDetails = {
      job_name: 'Group HR Head',
      job_code: 'GHR-1',
      location: 'Surat',
      salary: '40-50 LPA',
      company_name: 'Acme',
      company_one_line_pitch: 'A textile group',
      company_industry: 'Textiles',
      company_website_url: 'https://acme.example',
    },
  }: {
    fileContent?: { buffer: Buffer; mimeType: string } | null;
    uploadFails?: boolean;
    jobDetails?: Record<string, string>;
  } = {}) => {
    const fileService = {
      getFileContentById: jest.fn().mockResolvedValue(fileContent),
    };
    const attachmentProcessing = {
      uploadAttachmentFile: jest
        .fn()
        .mockResolvedValue(
          uploadFails
            ? undefined
            : { fileId: 'files-field-1', url: 'https://x/1', label: 'JD.pdf' },
        ),
      createAttachmentFromUploadedFile: jest.fn().mockResolvedValue({
        data: { data: { createAttachment: { id: 'attachment-1' } } },
      }),
    };
    const jdParserService = {
      processJDFromFile: jest.fn().mockResolvedValue(jobDetails),
    };
    const staticGraphQLService = {
      executeGraphQL: jest.fn().mockResolvedValue({ data: {} }),
    };
    const workspaceQueryService = {
      getWorkspaceIdFromToken: jest.fn().mockResolvedValue('workspace-1'),
    };

    const controller = new CandidateSourcingController(
      {} as never,
      workspaceQueryService as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      staticGraphQLService as never,
      {} as never,
      {} as never,
      {} as never,
      jdParserService as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      fileService as never,
      attachmentProcessing as never,
    );

    return {
      controller,
      fileService,
      attachmentProcessing,
      jdParserService,
      staticGraphQLService,
    };
  };

  const request = {
    body: { projectId, fileId, name: 'JD.pdf' },
    headers: { authorization: 'Bearer token-1' },
  };

  it('should attach the file to the project and fill its fields', async () => {
    const { controller, attachmentProcessing, staticGraphQLService } =
      buildController();

    const result = await controller.attachFileToProject(request);

    expect(
      attachmentProcessing.createAttachmentFromUploadedFile,
    ).toHaveBeenCalledWith(
      {
        input: expect.objectContaining({
          name: 'JD.pdf',
          file: [{ fileId: 'files-field-1', label: 'JD.pdf' }],
          fileCategory: 'TEXT_DOCUMENT',
          targetProjectId: projectId,
        }),
      },
      'token-1',
    );
    expect(staticGraphQLService.executeGraphQL).toHaveBeenCalledWith(
      expect.anything(),
      {
        idToUpdate: projectId,
        input: expect.objectContaining({
          name: 'Group HR Head',
          jobLocation: 'Surat',
          salaryBracket: '40-50 LPA',
          companyName: 'Acme',
          pathPosition: 'Textiles',
        }),
      },
      'token-1',
    );
    expect(result).toEqual({
      success: true,
      attachmentId: 'attachment-1',
      parsed: expect.objectContaining({ name: 'Group HR Head' }),
    });
  });

  it('should only attach when parseJd is false', async () => {
    const { controller, jdParserService, staticGraphQLService } =
      buildController();

    const result = await controller.attachFileToProject({
      ...request,
      body: { ...request.body, parseJd: false },
    });

    expect(jdParserService.processJDFromFile).not.toHaveBeenCalled();
    expect(staticGraphQLService.executeGraphQL).not.toHaveBeenCalled();
    expect(result).toEqual({
      success: true,
      attachmentId: 'attachment-1',
      parsed: null,
    });
  });

  it('should reject a file that is not in the agent chat folder', async () => {
    const { controller } = buildController({ fileContent: null });

    await expect(controller.attachFileToProject(request)).rejects.toThrow(
      'File not found',
    );
  });

  it('should fail when the file cannot be stored for the project', async () => {
    const { controller } = buildController({ uploadFails: true });

    await expect(controller.attachFileToProject(request)).rejects.toThrow(
      'Failed to store the file for the project',
    );
  });
});
