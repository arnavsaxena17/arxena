import { Readable } from 'stream';

import {
  type CandidateData,
  CandidateDataService,
} from 'src/engine/core-modules/candidate-sourcing/services/candidate-data.service';
import { ResumeReadParseUploadService } from 'src/engine/core-modules/candidate-sourcing/services/resume-read-parse-upload.service';

describe('CandidateDataService resume loading', () => {
  const getFileContentById = jest.fn();
  const read = jest.fn();
  const readResumeFromBuffer = jest.fn(async (buffer: Buffer) => ({
    text: buffer.toString(),
  }));
  const service = new CandidateDataService(
    {} as never,
    { read } as never,
    {
      isSupportedResumeFormat:
        ResumeReadParseUploadService.prototype.isSupportedResumeFormat,
      readResumeFromBuffer,
    } as never,
    { getFileContentById } as never,
    {} as never,
  );

  beforeEach(() => jest.clearAllMocks());

  it('should load a saved CV by its file id, not its web link', async () => {
    const candidate: CandidateData = {
      id: 'candidate-1',
      _attachments: [
        {
          name: 'Jane - CV.pdf',
          file: [
            {
              fileId: 'file-1',
              url: 'http://localhost:3000/file/files-field/file-1?token=t',
            },
          ],
        },
      ],
    };

    getFileContentById.mockResolvedValue({ buffer: Buffer.from('CV text') });

    await service.attachResumeTextToCandidates([candidate], 'workspace-1');

    expect(candidate.resume).toBe('CV text');
    expect(getFileContentById).toHaveBeenCalledWith({
      fileId: 'file-1',
      workspaceId: 'workspace-1',
      fileFolder: 'files-field',
    });
    expect(read).not.toHaveBeenCalled();
  });

  it('should still load an older CV from its storage path', async () => {
    const candidate: CandidateData = {
      id: 'candidate-1',
      _attachments: [{ name: 'CV.pdf', fullPath: 'attachment/cv.pdf' }],
    };

    read.mockResolvedValue(Readable.from([Buffer.from('Old CV')]));

    await service.attachResumeTextToCandidates([candidate], 'workspace-1');

    expect(candidate.resume).toBe('Old CV');
    expect(read).toHaveBeenCalledWith({
      folderPath: 'workspace-workspace-1/attachment',
      filename: 'cv.pdf',
    });
  });
});
