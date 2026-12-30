import { CandidateDataProcessorService } from 'src/engine/core-modules/arx-chat/services/candidate-engagement/candidate-data-processor.service';
import { canBeResumeFileName } from 'src/engine/core-modules/arx-chat/utils/attachment-processes';
import { CandidateDataService } from 'src/engine/core-modules/candidate-sourcing/services/candidate-data.service';

describe('canBeResumeFileName', () => {
  it.each(['CV.pdf', 'AsmitaRao.docx', 'JD Sharma.pdf', undefined])(
    'should accept %s',
    (name) => expect(canBeResumeFileName(name)).toBe(true),
  );

  it.each([
    'Offer Letter - Asmita Rao - Engineer.pdf',
    'Asmita Rao - Signed Offer Letter.pdf',
    'Job Description.pdf',
  ])('should reject %s', (name) =>
    expect(canBeResumeFileName(name)).toBe(false),
  );
});

// Attachments arrive newest first, and offer letters are newer than the resume
describe('resume pickers', () => {
  const letter = {
    id: 'letter',
    name: 'Offer Letter - Asmita Rao.pdf',
    downloadUrl: 'https://files.test/letter.pdf',
    file: [{ url: 'https://files.test/letter.pdf' }],
    fileCategory: 'TEXT_DOCUMENT',
  };
  const resume = {
    ...letter,
    id: 'resume',
    name: 'AsmitaRao.pdf',
    downloadUrl: 'https://files.test/resume.pdf',
    file: [{ url: 'https://files.test/resume.pdf' }],
  };

  it('should give the shortlist analysis the resume, or nothing', async () => {
    const service = new CandidateDataProcessorService(
      {} as never,
      {} as never,
      {} as never,
    ) as never as {
      downloadAndProcessResume: jest.Mock;
      getResumeContentFromAttachments: (
        attachments: object[],
        ...rest: string[]
      ) => Promise<string>;
    };

    service.downloadAndProcessResume = jest.fn(async (_url, name) => name);

    const read = (...attachments: object[]) =>
      service.getResumeContentFromAttachments(
        attachments,
        'id',
        'name',
        'token',
      );

    expect(await read(letter, resume)).toBe(resume.name);
    expect(await read(letter)).toBe('');
  });

  it('should give fitment and AI filtering the resume, or nothing', () => {
    const service = new CandidateDataService(
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
    ) as never as {
      pickResumeAttachment: (attachments: object[]) => object | null;
    };

    expect(service.pickResumeAttachment([letter, resume])).toBe(resume);
    expect(service.pickResumeAttachment([letter])).toBeNull();
  });
});
