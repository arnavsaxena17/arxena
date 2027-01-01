import { IncomingWhatsappMessages } from 'src/engine/core-modules/arx-chat/services/whatsapp-api/incoming-messages';
import { AttachmentProcessingService } from 'src/engine/core-modules/arx-chat/utils/attachment-processes';

describe('documents received over a linked account', () => {
  const pdf = Buffer.from('%PDF-1.4\n1 0 obj<</Type/Catalog>>endobj\n%%EOF\n');
  const attach = (documents: Array<{ name: string; file: Buffer }>) =>
    new IncomingWhatsappMessages({} as never, {} as never)[
      'attachDocumentsToCandidate'
    ](documents, { id: 'candidate-1', name: 'Asha Rao' } as never, 'token-1');

  afterEach(() => jest.restoreAllMocks());

  it('should attach them to the candidate, named by type when the provider gave no name', async () => {
    const create = jest
      .spyOn(
        AttachmentProcessingService.prototype,
        'createAttachmentFromBuffer',
      )
      .mockResolvedValue({ id: 'a', name: 'a', fileId: 'f' });

    await attach([
      { name: '', file: pdf },
      { name: 'my cv.pdf', file: pdf },
    ]);

    expect(create.mock.calls.map(([input]) => input)).toEqual([
      expect.objectContaining({
        name: 'Asha Rao - document.pdf',
        targetCandidateId: 'candidate-1',
      }),
      expect.objectContaining({ name: 'my cv.pdf' }),
    ]);
  });

  it('should not lose the message when a file cannot be attached', async () => {
    jest
      .spyOn(
        AttachmentProcessingService.prototype,
        'createAttachmentFromBuffer',
      )
      .mockRejectedValue(new Error('storage down'));

    await expect(attach([{ name: '', file: pdf }])).resolves.toBeUndefined();
  });
});
