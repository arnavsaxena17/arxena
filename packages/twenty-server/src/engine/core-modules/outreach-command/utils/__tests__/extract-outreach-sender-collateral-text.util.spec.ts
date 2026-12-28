import {
  extractOutreachSenderCollateralText,
  isOutreachSenderCollateralExtensionSupported,
} from 'src/engine/core-modules/outreach-command/utils/extract-outreach-sender-collateral-text.util';

describe('extractOutreachSenderCollateralText', () => {
  it('should accept txt and markdown extensions', () => {
    expect(isOutreachSenderCollateralExtensionSupported('notes.txt')).toBe(
      true,
    );
    expect(isOutreachSenderCollateralExtensionSupported('deck.md')).toBe(true);
    expect(isOutreachSenderCollateralExtensionSupported('slides.pptx')).toBe(
      false,
    );
  });

  it('should extract plain text files', async () => {
    const text = await extractOutreachSenderCollateralText({
      fileName: 'pitch.txt',
      fileBuffer: Buffer.from('We help factories book demos.', 'utf8'),
    });

    expect(text).toBe('We help factories book demos.');
  });

  it('should reject a malformed legacy Word file instead of returning its bytes as text', async () => {
    expect(isOutreachSenderCollateralExtensionSupported('resume.doc')).toBe(
      true,
    );
    await expect(
      extractOutreachSenderCollateralText({
        fileName: 'resume.doc',
        fileBuffer: Buffer.from([
          0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1,
        ]),
      }),
    ).rejects.toThrow('Could not extract text from the Word .doc file');
  });

  it('should reject PowerPoint with a clear message', async () => {
    await expect(
      extractOutreachSenderCollateralText({
        fileName: 'pitch.pptx',
        fileBuffer: Buffer.from('fake'),
      }),
    ).rejects.toThrow(/PowerPoint extraction is not supported/);
  });

  it('should reject unknown extensions', async () => {
    await expect(
      extractOutreachSenderCollateralText({
        fileName: 'pitch.xyz',
        fileBuffer: Buffer.from('fake'),
      }),
    ).rejects.toThrow(/Unsupported file type/);
  });
});
