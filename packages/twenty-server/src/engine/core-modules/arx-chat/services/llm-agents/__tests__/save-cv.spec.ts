import { ToolCallsProcessing } from 'src/engine/core-modules/arx-chat/services/llm-agents/tool-calls-processing';
import { AttachmentProcessingService } from 'src/engine/core-modules/arx-chat/utils/attachment-processes';

jest.mock(
  'src/engine/core-modules/arx-chat/services/messaging-controls',
  () => ({ MessagingControls: jest.fn() }),
);

describe('ToolCallsProcessing.saveCandidateCv', () => {
  const candidate = {
    id: 'candidate-1',
    name: 'Asha Rao',
    peopleId: 'person-1',
  } as never;
  const file = (id: string, name: string) => ({
    id,
    name,
    createdAt: '2027-01-01T10:00:00Z',
  });

  const save = (files: object[], fileName?: string) => {
    jest
      .spyOn(AttachmentProcessingService.prototype, 'fetchAttachmentsByTarget')
      .mockResolvedValue(files as never);

    return new ToolCallsProcessing({} as never, {} as never).saveCandidateCv(
      { fileName },
      candidate,
      'token-1',
    );
  };

  let updateAttachment: jest.SpyInstance;

  beforeEach(() => {
    updateAttachment = jest
      .spyOn(AttachmentProcessingService.prototype, 'updateAttachment')
      .mockResolvedValue(true);
  });

  afterEach(() => jest.restoreAllMocks());

  it('should file the only document as the CV and ignore an offer letter', async () => {
    const result = await save([
      file('offer', 'Offer letter.pdf'),
      file('cv', 'scan001.PDF'),
    ]);

    expect(updateAttachment).toHaveBeenCalledWith(
      'cv',
      { name: 'Asha Rao - CV.PDF', targetPersonId: 'person-1' },
      'token-1',
    );
    expect(result).toContain('Saved "scan001.PDF"');
  });

  it('should ask which file is the CV when there are several', async () => {
    const files = [file('a', 'new.pdf'), file('b', 'old.docx')];

    expect(await save(files)).toContain('which file is the CV?');
    expect(updateAttachment).not.toHaveBeenCalled();

    await save(files, 'NEW.pdf');
    expect(updateAttachment.mock.calls[0][0]).toBe('a');
  });

  it('should not claim a save when nothing usable arrived', async () => {
    expect(await save([file('photo', 'me.jpg')])).toContain('Not saved');
    expect(await save([file('cv', 'Asha Rao - CV.pdf')])).toContain(
      'already saved',
    );
    expect(updateAttachment).not.toHaveBeenCalled();
  });

  it('should fail when the record was not updated', async () => {
    updateAttachment.mockResolvedValue(false);

    await expect(save([file('cv', 'cv.pdf')])).rejects.toThrow('not updated');
  });
});
