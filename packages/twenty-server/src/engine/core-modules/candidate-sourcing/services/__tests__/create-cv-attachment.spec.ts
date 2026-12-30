import { mkdtempSync, rmSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';

import { CandidateService } from 'src/engine/core-modules/candidate-sourcing/services/candidate.service';

describe('CandidateService.createCvAttachment', () => {
  const directory = mkdtempSync(join(tmpdir(), 'cv-spec-'));
  const filePath = join(directory, 'Jane - CV.doc');
  const attachmentProcessing = {
    fetchAttachmentsByTarget: jest.fn(),
    uploadAttachmentFile: jest.fn(),
    createAttachmentFromUploadedFile: jest.fn(),
  };
  const fileService = { getFileContentById: jest.fn() };
  const service = Object.assign(Object.create(CandidateService.prototype), {
    attachmentProcessing,
    fileService,
    getWorkspaceIdFromToken: async () => 'workspace-1',
  }) as CandidateService;

  beforeEach(() => {
    jest.resetAllMocks();
    jest.spyOn(console, 'error').mockImplementation(() => undefined);
    attachmentProcessing.fetchAttachmentsByTarget.mockResolvedValue([
      { id: 'old', name: 'Jane - CV.doc', file: [{ fileId: 'old-file' }] },
    ]);
    attachmentProcessing.uploadAttachmentFile.mockResolvedValue({
      fileId: 'new-file',
    });
    attachmentProcessing.createAttachmentFromUploadedFile.mockResolvedValue({
      data: { data: { createAttachment: { id: 'new' } } },
    });
    fileService.getFileContentById.mockResolvedValue({
      buffer: Buffer.from('fake CV'),
    });
  });

  afterAll(() => rmSync(directory, { recursive: true }));

  const save = (candidateId: string) =>
    service.createCvAttachment(filePath, candidateId, '', 'token', 'person-1');

  it('should save a different file that has the same name', async () => {
    writeFileSync(filePath, 'real CV');

    await expect(save('candidate-1')).resolves.toMatchObject({
      attachmentId: 'new',
      alreadySaved: false,
    });
    expect(
      attachmentProcessing.createAttachmentFromUploadedFile,
    ).toHaveBeenCalledWith(
      {
        input: expect.objectContaining({
          targetCandidateId: 'candidate-1',
          targetPersonId: 'person-1',
        }),
      },
      'token',
    );
  });

  it('should return the saved copy when the content is identical', async () => {
    writeFileSync(filePath, 'fake CV');

    await expect(save('candidate-2')).resolves.toMatchObject({
      attachmentId: 'old',
      alreadySaved: true,
    });
    expect(attachmentProcessing.uploadAttachmentFile).not.toHaveBeenCalled();
  });

  it('should allow a retry after a failed upload', async () => {
    writeFileSync(filePath, 'real CV');
    attachmentProcessing.uploadAttachmentFile.mockResolvedValueOnce(undefined);

    await expect(save('candidate-3')).rejects.toThrow('Failed to upload');
    await expect(save('candidate-3')).resolves.toMatchObject({
      attachmentId: 'new',
    });
  });
});
